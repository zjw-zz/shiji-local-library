param(
    [int]$Port = 47123,
    [Parameter(Mandatory = $true)][string]$Token,
    [string]$Workspace = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
$workspaceRoot = (Resolve-Path -LiteralPath $Workspace).Path
$sessionPath = Join-Path $workspaceRoot 'bridge-session.json'
$configPath = Join-Path $workspaceRoot 'shiji.config.json'
$sidecarName = '.shiji-library.json'
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'ShijiLocalOpen'
$mediaCacheRoot = Join-Path ([System.IO.Path]::GetTempPath()) 'ShijiMediaCache'
$thumbnailCacheRoot = Join-Path $mediaCacheRoot 'thumbnails'
$transcodeCacheRoot = Join-Path $mediaCacheRoot 'video'
New-Item -ItemType Directory -Path $thumbnailCacheRoot -Force | Out-Null
New-Item -ItemType Directory -Path $transcodeCacheRoot -Force | Out-Null
$indexCacheRoot = Join-Path $env:LOCALAPPDATA 'Shiji'
$indexCachePath = Join-Path $indexCacheRoot 'media-id-cache.json'
$librarySnapshotPath = Join-Path $indexCacheRoot 'library-snapshot.json'
try { New-Item -ItemType Directory -Path $indexCacheRoot -Force | Out-Null } catch { }
$openSession = Join-Path $tempRoot ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $openSession -Force | Out-Null

$imageExt = 'jpg jpeg png gif webp bmp svg avif heic heif tif tiff ico'.Split(' ')
$videoExt = 'mp4 mov m4v mkv avi webm wmv flv mpg mpeg 3gp'.Split(' ')
$audioExt = 'mp3 wav flac aac ogg m4a wma opus'.Split(' ')
$script:SupportedExtensions = @{}
foreach ($ext in $imageExt) { $script:SupportedExtensions[$ext] = 'image' }
foreach ($ext in $videoExt) { $script:SupportedExtensions[$ext] = 'video' }
foreach ($ext in $audioExt) { $script:SupportedExtensions[$ext] = 'audio' }
$script:KindLabels = @{
    image = (-join @([char]0x56FE, [char]0x7247))
    video = (-join @([char]0x89C6, [char]0x9891))
    audio = (-join @([char]0x97F3, [char]0x9891))
}
$script:MimeTypes = @{
    jpg = 'image/jpeg'; jpeg = 'image/jpeg'; png = 'image/png'; gif = 'image/gif'; webp = 'image/webp'; bmp = 'image/bmp'; svg = 'image/svg+xml'; avif = 'image/avif'; heic = 'image/heic'; heif = 'image/heif'; tif = 'image/tiff'; tiff = 'image/tiff'; ico = 'image/x-icon'
    mp4 = 'video/mp4'; m4v = 'video/mp4'; mov = 'video/quicktime'; webm = 'video/webm'; mkv = 'video/x-matroska'; avi = 'video/x-msvideo'; wmv = 'video/x-ms-wmv'; flv = 'video/x-flv'; mpg = 'video/mpeg'; mpeg = 'video/mpeg'; '3gp' = 'video/3gpp'
    mp3 = 'audio/mpeg'; wav = 'audio/wav'; flac = 'audio/flac'; aac = 'audio/aac'; ogg = 'audio/ogg'; m4a = 'audio/mp4'; wma = 'audio/x-ms-wma'; opus = 'audio/ogg'
}
$script:Sidecar = @{}
$script:LegacySidecar = @{}
$script:Records = @()
$script:RecordById = @{}
$script:Config = $null
$script:Library = $null
$script:TranscodeJobs = @{}
$script:FfmpegPath = $null
$script:MediaIdCache = @{}

function Write-Utf8File {
    param([string]$Path, [string]$Text)
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Load-MediaIdCache {
    if ($script:MediaIdCache.Count -gt 0) { return }
    try {
        if (-not (Test-Path -LiteralPath $indexCachePath -PathType Leaf)) { return }
        $parsed = Get-Content -LiteralPath $indexCachePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ([int]$parsed.version -ne 1 -or $null -eq $parsed.entries) { return }
        foreach ($property in $parsed.entries.PSObject.Properties) { $script:MediaIdCache[$property.Name] = [string]$property.Value }
    } catch { $script:MediaIdCache = @{} }
}

function Save-MediaIdCache {
    try {
        $payload = [ordered]@{ version = 1; updatedAt = [DateTime]::UtcNow.ToString('o'); entries = $script:MediaIdCache }
        $text = $payload | ConvertTo-Json -Compress -Depth 4
        $temporary = "$indexCachePath.tmp"
        Write-Utf8File -Path $temporary -Text $text
        [System.IO.File]::Copy($temporary, $indexCachePath, $true); [System.IO.File]::Delete($temporary)
    } catch { }
}

function Save-LibrarySnapshot {
    param($Library)
    try {
        $payload = [ordered]@{
            version = 1; savedAt = [DateTime]::UtcNow.ToString('o'); rootPath = [string]$Library.rootPath; rootName = [string]$Library.rootName
            minFileSize = $Library.minFileSize; minFileSizeBytes = [long]$Library.minFileSizeBytes; directoryCount = [int]$Library.directoryCount; ignoredSmall = [int]$Library.ignoredSmall; problemCount = [int]$Library.problemCount; builtAt = [string]$Library.builtAt; files = $Library.files
        }
        $text = $payload | ConvertTo-Json -Compress -Depth 8; $temporary = "$librarySnapshotPath.tmp"; Write-Utf8File -Path $temporary -Text $text
        [System.IO.File]::Copy($temporary, $librarySnapshotPath, $true); [System.IO.File]::Delete($temporary)
    } catch { }
}

function Restore-LibrarySnapshot {
    try {
        if (-not (Test-Path -LiteralPath $librarySnapshotPath -PathType Leaf)) { return $false }
        $parsed = Get-Content -LiteralPath $librarySnapshotPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ([int]$parsed.version -ne 1 -or $null -eq $parsed.files) { return $false }
        $rootPath = Resolve-RootPath $script:Config.rootFolder
        if (-not (Test-Path -LiteralPath $rootPath -PathType Container)) { return $false }
        if (-not [string]::Equals([System.IO.Path]::GetFullPath($rootPath), [System.IO.Path]::GetFullPath([string]$parsed.rootPath), [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
        if ([double]$parsed.minFileSize.value -ne [double]$script:Config.minFileSize.value -or ([string]$parsed.minFileSize.unit).ToUpperInvariant() -ne [string]$script:Config.minFileSize.unit) { return $false }
        Load-Sidecar -RootPath $rootPath
        $restored = New-Object System.Collections.ArrayList; $recordMap = @{}
        foreach ($record in @($parsed.files)) {
            $record.tags = [object[]]@($script:KindLabels[[string]$record.kind]); $record.favorite = $false; $record.note = ''; $record.creditAuthor = [object[]]@(); $record.creditCharacter = [object[]]@(); $record.creditWork = [object[]]@(); $record.hasSavedMeta = $false
            if ($script:Sidecar.ContainsKey([string]$record.mediaId)) { Set-RecordMetadata -Record $record -Meta $script:Sidecar[[string]$record.mediaId]; $record.hasSavedMeta = $true }
            elseif ($script:LegacySidecar.ContainsKey([string]$record.id)) { Set-RecordMetadata -Record $record -Meta $script:LegacySidecar[[string]$record.id]; $record.hasSavedMeta = $true }
            $null = $restored.Add($record); $recordMap[[string]$record.id] = $record
        }
        $script:Records = [object[]]$restored.ToArray(); $script:RecordById = $recordMap
        $script:Library = [ordered]@{
            rootName = [string]$parsed.rootName; rootFolder = $script:Config.rootFolder; rootPath = $rootPath; rootExists = $true; minFileSize = $script:Config.minFileSize; minFileSizeBytes = [long]$parsed.minFileSizeBytes
            directoryCount = [int]$parsed.directoryCount; ignoredSmall = [int]$parsed.ignoredSmall; problemCount = [int]$parsed.problemCount; builtAt = [string]$parsed.builtAt; files = $script:Records; restoredFromSnapshot = $true
        }
        return $true
    } catch { return $false }
}

function Send-HttpResponse {
    param([System.IO.Stream]$Stream, [int]$StatusCode, [string]$ContentType, [byte[]]$Body, [string]$Reason = 'OK', [hashtable]$ExtraHeaders = @{})
    if ($null -eq $Body) { $Body = [byte[]]@() }
    $extra = ''
    foreach ($key in $ExtraHeaders.Keys) { $extra += "${key}: $($ExtraHeaders[$key])`r`n" }
    $header = "HTTP/1.1 $StatusCode $Reason`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nX-Content-Type-Options: nosniff`r`nAccept-Ranges: bytes`r`n$extra`r`n"
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
    $Stream.Flush()
}

function Send-Json {
    param([System.IO.Stream]$Stream, $Value, [int]$StatusCode = 200, [string]$Reason = 'OK')
    $json = $Value | ConvertTo-Json -Compress -Depth 12
    Send-HttpResponse -Stream $Stream -StatusCode $StatusCode -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -Reason $Reason
}

function Send-FileResponse {
    param([System.IO.Stream]$Stream, [string]$Path, [string]$ContentType, [long]$Start, [long]$Length, [long]$Total, [bool]$Partial, [string]$CacheControl = 'private, max-age=31536000, immutable')
    $status = if ($Partial) { 206 } else { 200 }
    $reason = if ($Partial) { 'Partial Content' } else { 'OK' }
    $extra = @{}
    if ($Partial) { $extra['Content-Range'] = "bytes $Start-$($Start + $Length - 1)/$Total" }
    $extraText = ''
    foreach ($key in $extra.Keys) { $extraText += "${key}: $($extra[$key])`r`n" }
    $header = "HTTP/1.1 $status $reason`r`nContent-Type: $ContentType`r`nContent-Length: $Length`r`nCache-Control: $CacheControl`r`nX-Content-Type-Options: nosniff`r`nAccept-Ranges: bytes`r`n${extraText}Connection: close`r`n`r`n"
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    $fileStream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $null = $fileStream.Seek($Start, [System.IO.SeekOrigin]::Begin)
        $remaining = $Length
        $buffer = New-Object byte[] 81920
        while ($remaining -gt 0) {
            $want = [int][Math]::Min([long]$buffer.Length, $remaining)
            $read = $fileStream.Read($buffer, 0, $want)
            if ($read -le 0) { break }
            $Stream.Write($buffer, 0, $read)
            $remaining -= $read
        }
        $Stream.Flush()
    } finally { $fileStream.Dispose() }
}

function Read-RequestHead {
    param([System.IO.Stream]$Stream)
    $memory = New-Object System.IO.MemoryStream
    $one = New-Object byte[] 1
    while ($memory.Length -lt 65536) {
        $read = $Stream.Read($one, 0, 1)
        if ($read -le 0) { break }
        $memory.WriteByte($one[0])
        $length = [int]$memory.Length
        if ($length -ge 4) {
            $bytes = $memory.GetBuffer()
            if ($bytes[$length - 4] -eq 13 -and $bytes[$length - 3] -eq 10 -and $bytes[$length - 2] -eq 13 -and $bytes[$length - 1] -eq 10) { break }
        }
    }
    return [System.Text.Encoding]::ASCII.GetString($memory.ToArray())
}

function Read-RequestText {
    param([System.IO.Stream]$Stream, [long]$Length)
    if ($Length -le 0) { return '' }
    if ($Length -gt 10MB) { throw 'Request body is too large.' }
    $bytes = New-Object byte[] ([int]$Length)
    $offset = 0
    while ($offset -lt $bytes.Length) {
        $read = $Stream.Read($bytes, $offset, $bytes.Length - $offset)
        if ($read -le 0) { throw 'Request body ended early.' }
        $offset += $read
    }
    return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Get-QueryValue {
    param([uri]$Uri, [string]$Name)
    foreach ($part in $Uri.Query.TrimStart('?').Split('&')) {
        $pair = $part.Split('=', 2)
        if ($pair.Length -eq 2 -and $pair[0] -eq $Name) { return [System.Uri]::UnescapeDataString($pair[1].Replace('+', ' ')) }
    }
    return ''
}

function Get-UnitMultiplier {
    param([string]$Unit)
    switch ($Unit.ToUpperInvariant()) { 'KB' { return [double]1024 } 'MB' { return [double](1024 * 1024) } 'GB' { return [double](1024 * 1024 * 1024) } default { throw 'Unsupported size unit.' } }
}

function Get-MinimumBytes {
    return [long]($script:Config.minFileSize.value * (Get-UnitMultiplier $script:Config.minFileSize.unit))
}

function Convert-CreditValues {
    param($Raw, [int]$Maximum = 12)
    $values = New-Object System.Collections.Generic.List[string]
    if ($null -ne $Raw) {
        foreach ($item in @($Raw)) {
            $text = ([string]$item).Trim().TrimStart('#') -replace '\s+', ' '
            $text = $text.Trim()
            if ($text.Length -gt 60) { $text = $text.Substring(0, 60) }
            if (-not $text) { continue }
            $duplicate = $false
            foreach ($existing in $values) { if ([string]::Equals($existing, $text, [System.StringComparison]::OrdinalIgnoreCase)) { $duplicate = $true; break } }
            if (-not $duplicate -and $values.Count -lt $Maximum) { $values.Add($text) }
        }
    }
    return ,([object[]]$values.ToArray())
}

function Read-Config {
    if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
        return [ordered]@{ rootFolder = (-join @([char]0x793A, [char]0x4F8B, [char]0x8D44, [char]0x6599, [char]0x5E93)); port = 47123; minFileSize = [ordered]@{ value = [double]1024; unit = 'KB' } }
    }
    $raw = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $raw.rootFolder) { throw 'rootFolder is required.' }
    $value = [double]1024; $unit = 'KB'
    $sizeProperty = $raw.PSObject.Properties['minFileSize']
    if ($null -ne $sizeProperty -and $null -ne $sizeProperty.Value) {
        $size = $sizeProperty.Value
        if ($null -ne $size.value) { $value = [double]$size.value }
        if ($null -ne $size.unit -and -not [string]::IsNullOrWhiteSpace([string]$size.unit)) { $unit = ([string]$size.unit).ToUpperInvariant() }
    }
    if ($value -lt 0 -or $value -gt 1000000000 -or [double]::IsNaN($value) -or [double]::IsInfinity($value)) { throw 'minFileSize.value is out of range.' }
    if ($unit -notin @('KB', 'MB', 'GB')) { throw 'minFileSize.unit must be KB, MB or GB.' }
    $port = 47123; $portProperty = $raw.PSObject.Properties['port']
    if ($null -ne $portProperty -and $null -ne $portProperty.Value) { $port = [int]$portProperty.Value }
    $config = [ordered]@{ rootFolder = [string]$raw.rootFolder; port = $port; minFileSize = [ordered]@{ value = $value; unit = $unit } }
    $ffmpegProperty = $raw.PSObject.Properties['ffmpegPath']
    if ($null -ne $ffmpegProperty -and -not [string]::IsNullOrWhiteSpace([string]$ffmpegProperty.Value)) { $config.ffmpegPath = [string]$ffmpegProperty.Value }
    return $config
}

function Save-Config {
    $rootJson = [string]$script:Config.rootFolder | ConvertTo-Json -Compress
    $valueText = ([double]$script:Config.minFileSize.value).ToString('G17', [System.Globalization.CultureInfo]::InvariantCulture)
    $ffmpegLine = ''; if ($script:Config.Contains('ffmpegPath') -and $script:Config.ffmpegPath) { $ffmpegJson = [string]$script:Config.ffmpegPath | ConvertTo-Json -Compress; $ffmpegLine = ",`n  `"ffmpegPath`": $ffmpegJson" }
    $text = "{`n  `"rootFolder`": $rootJson,`n  `"port`": $([int]$script:Config.port),`n  `"minFileSize`": {`n    `"value`": $valueText,`n    `"unit`": `"$($script:Config.minFileSize.unit)`"`n  }$ffmpegLine`n}`n"
    $temporary = "$configPath.tmp"
    Write-Utf8File -Path $temporary -Text $text
    try { [System.IO.File]::Copy($temporary, $configPath, $true) } finally { if (Test-Path -LiteralPath $temporary) { [System.IO.File]::Delete($temporary) } }
}

function Resolve-RootPath {
    param([string]$Configured)
    if ([System.IO.Path]::IsPathRooted($Configured)) { return [System.IO.Path]::GetFullPath($Configured) }
    return [System.IO.Path]::GetFullPath((Join-Path $workspaceRoot $Configured))
}

function Get-DirectoryListing {
    param([string]$RequestedPath)
    $items = New-Object System.Collections.ArrayList
    if ([string]::IsNullOrWhiteSpace($RequestedPath)) {
        foreach ($drive in [System.IO.DriveInfo]::GetDrives()) {
            try {
                if (-not $drive.IsReady) { continue }
                $label = if ([string]::IsNullOrWhiteSpace($drive.VolumeLabel)) { $drive.Name } else { "$($drive.VolumeLabel) ($($drive.Name))" }
                $null = $items.Add([ordered]@{ name = $label; path = $drive.RootDirectory.FullName; detail = [string]$drive.DriveType })
            } catch { }
        }
        return [ordered]@{ name = 'Drives'; path = ''; parent = $null; directories = [object[]]$items.ToArray() }
    }
    $fullPath = [System.IO.Path]::GetFullPath($RequestedPath)
    if (-not [System.IO.Directory]::Exists($fullPath)) { throw 'Folder does not exist.' }
    $directory = New-Object System.IO.DirectoryInfo($fullPath)
    try { $children = [System.IO.Directory]::GetDirectories($fullPath) } catch { throw 'Folder cannot be read.' }
    foreach ($child in ($children | Sort-Object { [System.IO.Path]::GetFileName($_) })) {
        $null = $items.Add([ordered]@{ name = [System.IO.Path]::GetFileName($child); path = $child; detail = 'Folder' })
    }
    $parentPath = if ($null -ne $directory.Parent) { $directory.Parent.FullName } else { $null }
    $displayName = if ([string]::IsNullOrWhiteSpace($directory.Name)) { $directory.FullName } else { $directory.Name }
    return [ordered]@{ name = $displayName; path = $directory.FullName; parent = $parentPath; directories = [object[]]$items.ToArray() }
}

function Normalize-RelativePath {
    param([string]$Path)
    return $Path.Replace('\', '/').TrimStart('/')
}

function Get-ContentMediaId {
    param([string]$Path, [long]$Size)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        if ($Size -le 524288) {
            $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            try { $hash = $sha.ComputeHash($stream) } finally { $stream.Dispose() }
        } else {
            $sampleSize = 65536
            $memory = New-Object System.IO.MemoryStream
            try {
                $prefix = [System.Text.Encoding]::ASCII.GetBytes("shiji-media-v1:${Size}:")
                $memory.Write($prefix, 0, $prefix.Length)
                $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                try {
                    $positions = @([long]0, [long]([Math]::Floor($Size / 2) - 32768), [long]($Size - $sampleSize))
                    $buffer = New-Object byte[] $sampleSize
                    foreach ($position in $positions) {
                        $null = $stream.Seek([long]$position, [System.IO.SeekOrigin]::Begin)
                        $offset = 0
                        while ($offset -lt $sampleSize) {
                            $read = $stream.Read($buffer, $offset, $sampleSize - $offset)
                            if ($read -le 0) { break }
                            $offset += $read
                        }
                        $memory.Write($buffer, 0, $offset)
                    }
                } finally { $stream.Dispose() }
                $hash = $sha.ComputeHash($memory.ToArray())
            } finally { $memory.Dispose() }
        }
        $hex = -join ($hash[0..23] | ForEach-Object { $_.ToString('x2') })
        return "mid_$hex"
    } catch { return $null } finally { $sha.Dispose() }
}

function Get-CachedImagePreview {
    param($Record, [string]$SourcePath, [int]$MaximumDimension)
    if ($Record.ext -notin @('jpg', 'jpeg', 'png', 'bmp', 'tif', 'tiff')) { return $null }
    $safeId = [regex]::Replace([string]$Record.mediaId, '[^a-zA-Z0-9_-]', '_')
    $cacheName = "${safeId}_$($Record.size)_$($Record.modified)_$MaximumDimension.jpg"
    $cachePath = Join-Path $thumbnailCacheRoot $cacheName
    if (Test-Path -LiteralPath $cachePath -PathType Leaf) { return $cachePath }
    Add-Type -AssemblyName System.Drawing
    $sourceImage = $null; $bitmap = $null; $graphics = $null; $encoderParameters = $null; $temporary = "$cachePath.$([Guid]::NewGuid().ToString('N')).tmp"
    try {
        $sourceImage = [System.Drawing.Image]::FromFile($SourcePath)
        $scale = [Math]::Min(1.0, [Math]::Min($MaximumDimension / [double]$sourceImage.Width, $MaximumDimension / [double]$sourceImage.Height))
        if ($scale -ge 0.999) { return $null }
        $targetWidth = [Math]::Max(1, [int][Math]::Round($sourceImage.Width * $scale)); $targetHeight = [Math]::Max(1, [int][Math]::Round($sourceImage.Height * $scale))
        $bitmap = New-Object System.Drawing.Bitmap($targetWidth, $targetHeight, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.Clear([System.Drawing.Color]::White); $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.DrawImage($sourceImage, 0, 0, $targetWidth, $targetHeight)
        $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $encoderParameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
        $encoderParameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)
        $bitmap.Save($temporary, $jpeg, $encoderParameters)
        try { [System.IO.File]::Move($temporary, $cachePath) } catch { if (-not (Test-Path -LiteralPath $cachePath -PathType Leaf)) { throw } }
        return $cachePath
    } catch { return $null }
    finally {
        if ($encoderParameters) { $encoderParameters.Dispose() }; if ($graphics) { $graphics.Dispose() }; if ($bitmap) { $bitmap.Dispose() }; if ($sourceImage) { $sourceImage.Dispose() }
        if (Test-Path -LiteralPath $temporary) { try { [System.IO.File]::Delete($temporary) } catch { } }
    }
}

function Get-CachedVideoPoster {
    param($Record, [string]$SourcePath, [int]$MaximumDimension)
    if ($Record.kind -ne 'video') { return $null }
    $safeId = [regex]::Replace([string]$Record.mediaId, '[^a-zA-Z0-9_-]', '_')
    $cachePath = Join-Path $thumbnailCacheRoot "${safeId}_$($Record.size)_$($Record.modified)_poster_$MaximumDimension.jpg"
    if (Test-Path -LiteralPath $cachePath -PathType Leaf) { return $cachePath }
    $ffmpeg = Find-FfmpegPath; if (-not $ffmpeg) { return $null }
    foreach ($seek in @('00:00:01.000', '00:00:00.100')) {
        $suffix = [Guid]::NewGuid().ToString('N'); $temporary = "$cachePath.$suffix.tmp.jpg"; $errors = "$cachePath.$suffix.log"; $output = "$cachePath.$suffix.out"
        $arguments = @('-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', $seek, '-i', $SourcePath, '-frames:v', '1', '-vf', "scale=${MaximumDimension}:${MaximumDimension}:force_original_aspect_ratio=decrease", '-q:v', '4', $temporary)
        try {
            & $ffmpeg @arguments 2>$errors | Out-Null
            if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $temporary -PathType Leaf) -and (New-Object System.IO.FileInfo($temporary)).Length -gt 0) {
                try { [System.IO.File]::Copy($temporary, $cachePath, $true); return $cachePath } catch { }
            }
        } catch { }
        finally { foreach ($path in @($temporary, $errors, $output)) { if (Test-Path -LiteralPath $path) { try { [System.IO.File]::Delete($path) } catch { } } } }
    }
    return $null
}

function Find-FfmpegPath {
    if ($script:FfmpegPath -and (Test-Path -LiteralPath $script:FfmpegPath -PathType Leaf)) { return $script:FfmpegPath }
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($script:Config.Contains('ffmpegPath') -and $script:Config.ffmpegPath) { $candidates.Add([string]$script:Config.ffmpegPath) }
    if ($env:SHIJI_FFMPEG) { $candidates.Add([string]$env:SHIJI_FFMPEG) }
    $candidates.Add((Join-Path $workspaceRoot 'tools\ffmpeg.exe'))
    $command = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1; if ($command) { $candidates.Add([string]$command.Source) }
    $candidates.Add((Join-Path $env:ProgramFiles 'Free Download Manager\ffmpeg.exe'))
    foreach ($candidate in $candidates) { if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { $script:FfmpegPath = [System.IO.Path]::GetFullPath($candidate); return $script:FfmpegPath } }
    return $null
}

function Get-TranscodeState {
    param($Record)
    $safeId = [regex]::Replace([string]$Record.mediaId, '[^a-zA-Z0-9_-]', '_')
    $key = "${safeId}_$($Record.size)_$($Record.modified)_h264v1"
    $target = Join-Path $transcodeCacheRoot "$key.mp4"; $partial = Join-Path $transcodeCacheRoot "$key.partial.mp4"; $errors = Join-Path $transcodeCacheRoot "$key.err.log"; $output = Join-Path $transcodeCacheRoot "$key.out.log"
    if (Test-Path -LiteralPath $target -PathType Leaf) { $info = New-Object System.IO.FileInfo($target); if ($info.Length -gt 0) { return [ordered]@{ ok = $true; state = 'ready'; path = $target } } }
    if ($script:TranscodeJobs.ContainsKey($key)) {
        $job = $script:TranscodeJobs[$key]; $job.Process.Refresh()
        if (-not $job.Process.HasExited) { return [ordered]@{ ok = $true; state = 'running' } }
        $exitCode = -1; try { $exitCode = [int]$job.Process.ExitCode } catch { }
        $tail = @(Get-Content -LiteralPath $errors -Tail 30 -ErrorAction SilentlyContinue); $completedMarker = (($tail -join "`n") -match 'muxing overhead|Lsize=')
        if (($exitCode -eq 0 -or $completedMarker) -and (Test-Path -LiteralPath $partial -PathType Leaf)) {
            try {
                [System.IO.File]::Copy($partial, $target, $true); [System.IO.File]::Delete($partial)
                $script:TranscodeJobs.Remove($key); return [ordered]@{ ok = $true; state = 'ready'; path = $target }
            } catch { return [ordered]@{ ok = $false; state = 'failed'; error = "Unable to finalize converted video: $($_.Exception.Message)" } }
        }
        $message = "Video conversion failed (ffmpeg exit $exitCode)."
        if ($tail.Count -gt 0) { $problem = $tail | Where-Object { $_ -match 'Error|failed|Invalid|not found|Unable|No such|unsupported' } | Select-Object -Last 1; if ($problem) { $message = [string]$problem } }
        $script:TranscodeJobs.Remove($key); if (Test-Path -LiteralPath $partial) { try { [System.IO.File]::Delete($partial) } catch { } }
        return [ordered]@{ ok = $false; state = 'failed'; error = $message }
    }
    if (Test-Path -LiteralPath $errors -PathType Leaf) { $tail = @(Get-Content -LiteralPath $errors -Tail 4 -ErrorAction SilentlyContinue); if ($tail.Count -gt 0) { return [ordered]@{ ok = $false; state = 'failed'; error = [string]$tail[$tail.Count - 1] } } }
    return [ordered]@{ ok = $true; state = 'not_started' }
}

function Start-VideoTranscode {
    param($Record)
    $current = Get-TranscodeState $Record
    if ($current.state -in @('ready', 'running', 'failed')) { return $current }
    $ffmpeg = Find-FfmpegPath; if (-not $ffmpeg) { return [ordered]@{ ok = $false; state = 'unavailable'; error = 'No ffmpeg executable was found.' } }
    $safeId = [regex]::Replace([string]$Record.mediaId, '[^a-zA-Z0-9_-]', '_'); $key = "${safeId}_$($Record.size)_$($Record.modified)_h264v1"
    $target = Join-Path $transcodeCacheRoot "$key.mp4"; $partial = Join-Path $transcodeCacheRoot "$key.partial.mp4"; $errors = Join-Path $transcodeCacheRoot "$key.err.log"; $output = Join-Path $transcodeCacheRoot "$key.out.log"
    foreach ($path in @($partial, $errors, $output)) { if (Test-Path -LiteralPath $path) { try { [System.IO.File]::Delete($path) } catch { } } }
    $sourcePath = Join-Path (Resolve-RootPath $script:Config.rootFolder) ([string]$Record.id).Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    $arguments = "-hide_banner -y -i `"$sourcePath`" -map 0:v:0 -map 0:a:0? -c:v h264_mf -b:v 5000k -maxrate 7000k -bufsize 14000k -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart -max_muxing_queue_size 2048 `"$partial`""
    try {
        $process = Start-Process -FilePath $ffmpeg -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput $output -RedirectStandardError $errors
        $script:TranscodeJobs[$key] = @{ Process = $process; Target = $target; Partial = $partial; Errors = $errors; StartedAt = [DateTime]::UtcNow }
        return [ordered]@{ ok = $true; state = 'running' }
    } catch { return [ordered]@{ ok = $false; state = 'failed'; error = $_.Exception.Message } }
}

function Convert-SidecarEntry {
    param($Raw)
    $tags = New-Object System.Collections.Generic.List[string]
    if ($null -ne $Raw.tags) {
        foreach ($tag in @($Raw.tags)) {
            $text = ([string]$tag).Trim().TrimStart('#').Replace(',', ' ').Replace([string][char]0xFF0C, ' ').Replace([string][char]0x3001, ' ')
            $text = ($text -replace '\s+', ' ').Trim()
            if ($text.Length -gt 24) { $text = $text.Substring(0, 24) }
            if ($text -and -not ($tags -contains $text) -and $tags.Count -lt 50) { $tags.Add($text) }
        }
    }
    return [ordered]@{
        tags = [object[]]$tags.ToArray(); favorite = [bool]$Raw.favorite; note = ([string]$Raw.note).Substring(0, [Math]::Min(500, ([string]$Raw.note).Length))
        creditAuthor = (Convert-CreditValues $Raw.creditAuthor); creditCharacter = (Convert-CreditValues $Raw.creditCharacter); creditWork = (Convert-CreditValues $Raw.creditWork); updatedAt = [long]$Raw.updatedAt
    }
}

function Load-Sidecar {
    param([string]$RootPath)
    $script:Sidecar = @{}; $script:LegacySidecar = @{}
    $path = Join-Path $RootPath $sidecarName
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return }
    try {
        $info = Get-Item -LiteralPath $path; if ($info.Length -gt 10MB) { return }
        $parsed = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($parsed.app -ne 'shiji-local-library' -or $parsed.version -notin @(1, 2) -or $null -eq $parsed.files) { return }
        foreach ($property in $parsed.files.PSObject.Properties) {
            $entry = Convert-SidecarEntry $property.Value
            if ([int]$parsed.version -eq 1) { $script:LegacySidecar[$property.Name] = $entry } else { $script:Sidecar[$property.Name] = $entry }
        }
    } catch { }
}

function Save-Sidecar {
    param([string]$RootPath)
    try {
        $manifest = [ordered]@{ version = 2; app = 'shiji-local-library'; idAlgorithm = 'content-sample-sha256-v1'; updatedAt = [DateTime]::UtcNow.ToString('o'); files = $script:Sidecar }
        $text = ($manifest | ConvertTo-Json -Depth 12) + "`n"
        $target = Join-Path $RootPath $sidecarName; $temporary = "$target.tmp"
        Write-Utf8File -Path $temporary -Text $text
        [System.IO.File]::Copy($temporary, $target, $true); [System.IO.File]::Delete($temporary)
        return $true
    } catch { return $false }
}

function Set-RecordMetadata {
    param($Record, $Meta)
    if ($null -eq $Meta.tags -or @($Meta.tags).Count -eq 0) { $Record.tags = [object[]]@($script:KindLabels[$Record.kind]) } else { $Record.tags = [object[]]@($Meta.tags) }
    $Record.favorite = [bool]$Meta.favorite; $Record.note = [string]$Meta.note
    $Record.creditAuthor = (Convert-CreditValues $Meta.creditAuthor); $Record.creditCharacter = (Convert-CreditValues $Meta.creditCharacter); $Record.creditWork = (Convert-CreditValues $Meta.creditWork)
}

function Build-Library {
    $rootPath = Resolve-RootPath $script:Config.rootFolder
    $rootExists = Test-Path -LiteralPath $rootPath -PathType Container
    $records = New-Object System.Collections.ArrayList
    $recordMap = @{}
    $directories = 0; $ignoredSmall = 0; $problems = 0; $migrated = $false; $cacheDirty = $false
    if ($rootExists) {
        Load-MediaIdCache
        Load-Sidecar -RootPath $rootPath
        $minimum = Get-MinimumBytes; $rootLeaf = Split-Path -Path $rootPath -Leaf
        $stack = New-Object System.Collections.Generic.Stack[string]; $stack.Push($rootPath)
        while ($stack.Count -gt 0) {
            $directory = $stack.Pop(); $directories++
            try { $entries = [System.IO.Directory]::GetFileSystemEntries($directory) } catch { $problems++; continue }
            foreach ($entry in $entries) {
                if ([System.IO.Directory]::Exists($entry)) { $stack.Push($entry); continue }
                $extension = [System.IO.Path]::GetExtension($entry).TrimStart('.').ToLowerInvariant()
                if (-not $script:SupportedExtensions.ContainsKey($extension)) { continue }
                try { $info = New-Object System.IO.FileInfo($entry) } catch { $problems++; continue }
                if ($info.Length -lt $minimum) { $ignoredSmall++; continue }
                $relative = Normalize-RelativePath ($entry.Substring($rootPath.Length).TrimStart('\', '/'))
                $modified = [long](($info.LastWriteTimeUtc - [datetime]'1970-01-01T00:00:00Z').TotalMilliseconds)
                $cacheKey = "$entry|$($info.Length)|$modified"
                if ($script:MediaIdCache.ContainsKey($cacheKey)) { $mediaId = [string]$script:MediaIdCache[$cacheKey] }
                else { $mediaId = Get-ContentMediaId -Path $entry -Size $info.Length; if ($mediaId) { $script:MediaIdCache[$cacheKey] = $mediaId; $cacheDirty = $true } }
                if (-not $mediaId) { $problems++; continue }
                $kind = $script:SupportedExtensions[$extension]; $parent = [System.IO.Path]::GetDirectoryName($relative); $parentUi = Normalize-RelativePath $parent
                $displayDirectory = if ($parentUi) { "$rootLeaf/$parentUi" } else { $rootLeaf }
                $record = [ordered]@{
                    id = $relative; mediaId = $mediaId; name = $info.Name; path = "$rootLeaf/$relative"; ext = $extension; kind = $kind; size = [long]$info.Length; modified = $modified; directory = $displayDirectory; isDemo = $false; hasSavedMeta = $false
                    tags = [object[]]@($script:KindLabels[$kind]); favorite = $false; note = ''; creditAuthor = [object[]]@(); creditCharacter = [object[]]@(); creditWork = [object[]]@()
                }
                if ($script:Sidecar.ContainsKey($mediaId)) { Set-RecordMetadata -Record $record -Meta $script:Sidecar[$mediaId]; $record.hasSavedMeta = $true }
                elseif ($script:LegacySidecar.ContainsKey($relative)) {
                    $legacyEntry = $script:LegacySidecar[$relative]; Set-RecordMetadata -Record $record -Meta $legacyEntry; $record.hasSavedMeta = $true
                    $script:Sidecar[$mediaId] = [ordered]@{ tags = [object[]]$record.tags; favorite = $record.favorite; note = $record.note; creditAuthor = $record.creditAuthor; creditCharacter = $record.creditCharacter; creditWork = $record.creditWork; updatedAt = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) }; $migrated = $true
                }
                $null = $records.Add($record); $recordMap[$relative] = $record
            }
        }
    }
    $script:Records = [object[]]$records.ToArray(); $script:RecordById = $recordMap
    $script:Library = [ordered]@{
        rootName = if ($rootExists) { Split-Path -Path $rootPath -Leaf } else { Split-Path -Path $rootPath -Leaf }; rootFolder = $script:Config.rootFolder; rootPath = $rootPath; rootExists = $rootExists
        minFileSize = $script:Config.minFileSize; minFileSizeBytes = [long]($script:Config.minFileSize.value * (Get-UnitMultiplier $script:Config.minFileSize.unit)); directoryCount = $directories; ignoredSmall = $ignoredSmall; problemCount = $problems; builtAt = [DateTime]::UtcNow.ToString('o'); files = $script:Records
    }
    if ($migrated) { Save-Sidecar -RootPath $rootPath | Out-Null }
    if ($cacheDirty) { Save-MediaIdCache }
    Save-LibrarySnapshot -Library $script:Library
    return $script:Library
}

function Update-MediaMetadata {
    param($Payload)
    $id = [string]$Payload.id; if (-not $id -or -not $script:RecordById.ContainsKey($id)) { throw 'Media record was not found.' }
    $record = $script:RecordById[$id]
    $tags = New-Object System.Collections.Generic.List[string]
    foreach ($tag in @($Payload.tags)) {
        $text = ([string]$tag).Trim().TrimStart('#').Replace(',', ' ').Replace([string][char]0xFF0C, ' ').Replace([string][char]0x3001, ' '); $text = ($text -replace '\s+', ' ').Trim()
        if ($text.Length -gt 24) { $text = $text.Substring(0, 24) }; if ($text -and -not ($tags -contains $text) -and $tags.Count -lt 50) { $tags.Add($text) }
    }
    $note = [string]$Payload.note; if ($note.Length -gt 500) { $note = $note.Substring(0, 500) }
    $author = Convert-CreditValues $Payload.creditAuthor
    $character = Convert-CreditValues $Payload.creditCharacter
    $work = Convert-CreditValues $Payload.creditWork
    $record.tags = [object[]]$tags.ToArray(); $record.favorite = [bool]$Payload.favorite; $record.note = $note; $record.creditAuthor = $author; $record.creditCharacter = $character; $record.creditWork = $work; $record.hasSavedMeta = $true
    $now = [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    $script:Sidecar[$record.mediaId] = [ordered]@{ tags = $record.tags; favorite = $record.favorite; note = $record.note; creditAuthor = $author; creditCharacter = $character; creditWork = $work; updatedAt = $now }
    $saved = Save-Sidecar -RootPath (Resolve-RootPath $script:Config.rootFolder)
    return [ordered]@{ ok = $saved; record = $record }
}

$hadConfigFile = Test-Path -LiteralPath $configPath -PathType Leaf
$script:Config = Read-Config
if (-not $hadConfigFile) { Save-Config }
if (-not (Restore-LibrarySnapshot)) { Build-Library | Out-Null }
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
$sessionInfo = @{ port = $Port; token = $Token; pid = $PID; workspace = $workspaceRoot } | ConvertTo-Json -Compress
Write-Utf8File -Path $sessionPath -Text $sessionInfo

$staticFiles = @{
    '/' = @('index.html', 'text/html; charset=utf-8'); '/index.html' = @('index.html', 'text/html; charset=utf-8'); '/styles.css' = @('styles.css', 'text/css; charset=utf-8'); '/app.js' = @('app.js', 'text/javascript; charset=utf-8'); '/favicon.svg' = @('favicon.svg', 'image/svg+xml')
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient(); $stream = $null
        try {
            $client.ReceiveTimeout = 30000; $client.SendTimeout = 30000; $stream = $client.GetStream()
            $head = Read-RequestHead -Stream $stream; if ([string]::IsNullOrWhiteSpace($head)) { continue }
            $lines = $head -split "`r`n"; $request = $lines[0].Split(' '); if ($request.Length -lt 2) { continue }
            $method = $request[0].ToUpperInvariant(); $uri = [uri]("http://127.0.0.1:$Port" + $request[1]); $path = $uri.AbsolutePath
            $contentLength = [long]0; $rangeHeader = ''
            foreach ($line in $lines) {
                if ($line -match '^Content-Length:\s*(\d+)$') { $contentLength = [long]$Matches[1] }
                if ($line -match '^Range:\s*bytes=(\d+)-(\d*)$') { $rangeHeader = $line }
            }

            if ($path.StartsWith('/api/') -and (Get-QueryValue $uri 'token') -ne $Token) { Send-Json $stream @{ ok = $false; error = 'unauthorized' } 403 'Forbidden'; continue }
            if ($method -eq 'GET' -and $path -eq '/api/health') { Send-Json $stream @{ ok = $true; service = 'shiji-bridge'; version = 2 }; continue }
            if ($method -eq 'GET' -and $path -eq '/api/config') { Send-Json $stream @{ ok = $true; config = $script:Config; library = $script:Library }; continue }
            if ($method -eq 'PUT' -and $path -eq '/api/config') {
                $payload = (Read-RequestText $stream $contentLength) | ConvertFrom-Json
                $value = [double]$payload.minFileSize.value; $unit = ([string]$payload.minFileSize.unit).ToUpperInvariant()
                if ($value -lt 0 -or $value -gt 1000000000 -or $unit -notin @('KB', 'MB', 'GB')) { Send-Json $stream @{ ok = $false; error = 'invalid size threshold' } 400 'Bad Request'; continue }
                $script:Config.minFileSize = [ordered]@{ value = $value; unit = $unit }; Save-Config; $library = Build-Library
                Send-Json $stream @{ ok = $true; config = $script:Config; library = $library }; continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/folders') {
                try { Send-Json $stream @{ ok = $true; listing = (Get-DirectoryListing (Get-QueryValue $uri 'path')) } }
                catch { Send-Json $stream @{ ok = $false; error = $_.Exception.Message } 400 'Folder Listing Failed' }
                continue
            }
            if ($method -eq 'POST' -and $path -eq '/api/select-folder') {
                try {
                    $payload = (Read-RequestText $stream $contentLength) | ConvertFrom-Json
                    $selectedPath = [string]$payload.path
                    if ([string]::IsNullOrWhiteSpace($selectedPath) -or -not [System.IO.Path]::IsPathRooted($selectedPath)) { Send-Json $stream @{ ok = $false; error = 'an absolute folder path is required' } 400 'Bad Request'; continue }
                    $selectedPath = [System.IO.Path]::GetFullPath($selectedPath)
                    if (-not [System.IO.Directory]::Exists($selectedPath)) { Send-Json $stream @{ ok = $false; error = 'selected folder does not exist' } 400 'Bad Request'; continue }
                    $script:Config.rootFolder = $selectedPath
                    Save-Config
                    $library = Build-Library
                    Send-Json $stream @{ ok = $true; selectedPath = $selectedPath; config = $script:Config; library = $library }
                } catch { Send-Json $stream @{ ok = $false; error = $_.Exception.Message } 500 'Folder Selection Failed' }
                continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/library') { Send-Json $stream @{ ok = $true; library = $script:Library }; continue }
            if ($method -eq 'POST' -and $path -eq '/api/rescan') { Send-Json $stream @{ ok = $true; library = (Build-Library) }; continue }
            if ($method -eq 'POST' -and $path -eq '/api/metadata') {
                $payload = (Read-RequestText $stream $contentLength) | ConvertFrom-Json
                try { Send-Json $stream (Update-MediaMetadata $payload) } catch { Send-Json $stream @{ ok = $false; error = $_.Exception.Message } 400 'Bad Request' }
                continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/thumbnail') {
                $id = Get-QueryValue $uri 'id'; if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                $record = $script:RecordById[$id]; $filePath = Join-Path (Resolve-RootPath $script:Config.rootFolder) $record.id.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
                if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { Send-Json $stream @{ ok = $false; error = 'media file not found' } 404 'Not Found'; continue }
                $width = [int]0; [void][int]::TryParse((Get-QueryValue $uri 'w'), [ref]$width); $width = [Math]::Max(160, [Math]::Min(2560, $(if ($width -gt 0) { $width } else { 640 })))
                if ($record.kind -eq 'video') {
                    $posterPath = Get-CachedVideoPoster -Record $record -SourcePath $filePath -MaximumDimension $width
                    if ($posterPath) { $posterInfo = New-Object System.IO.FileInfo($posterPath); Send-FileResponse -Stream $stream -Path $posterPath -ContentType 'image/jpeg' -Start 0 -Length $posterInfo.Length -Total $posterInfo.Length -Partial $false; continue }
                    Send-Json $stream @{ ok = $false; error = 'video poster is unavailable' } 415 'Poster Unavailable'; continue
                }
                $previewPath = Get-CachedImagePreview -Record $record -SourcePath $filePath -MaximumDimension $width
                if ($previewPath) { $previewInfo = New-Object System.IO.FileInfo($previewPath); Send-FileResponse -Stream $stream -Path $previewPath -ContentType 'image/jpeg' -Start 0 -Length $previewInfo.Length -Total $previewInfo.Length -Partial $false; continue }
                $originalInfo = New-Object System.IO.FileInfo($filePath); $contentType = if ($script:MimeTypes.ContainsKey($record.ext)) { $script:MimeTypes[$record.ext] } else { 'application/octet-stream' }
                Send-FileResponse -Stream $stream -Path $filePath -ContentType $contentType -Start 0 -Length $originalInfo.Length -Total $originalInfo.Length -Partial $false; continue
            }
            if ($method -eq 'POST' -and $path -eq '/api/prepare-video') {
                $id = Get-QueryValue $uri 'id'; if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                $record = $script:RecordById[$id]; if ($record.kind -ne 'video') { Send-Json $stream @{ ok = $false; error = 'media is not a video' } 400 'Bad Request'; continue }
                $state = Start-VideoTranscode $record; Send-Json $stream @{ ok = [bool]$state.ok; state = [string]$state.state; error = [string]$state.error }
                continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/video-status') {
                $id = Get-QueryValue $uri 'id'; if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                $state = Get-TranscodeState $script:RecordById[$id]; Send-Json $stream @{ ok = [bool]$state.ok; state = [string]$state.state; error = [string]$state.error }
                continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/transcoded') {
                $id = Get-QueryValue $uri 'id'; if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                $state = Get-TranscodeState $script:RecordById[$id]; if ($state.state -ne 'ready') { Send-Json $stream @{ ok = $false; error = 'converted video is not ready'; state = [string]$state.state } 409 'Not Ready'; continue }
                $convertedPath = [string]$state.path; $convertedInfo = New-Object System.IO.FileInfo($convertedPath); $start = [long]0; $end = [long]($convertedInfo.Length - 1); $partial = $false
                if ($rangeHeader -and $rangeHeader -match 'bytes=(\d+)-(\d*)$') { $start = [long]$Matches[1]; if ($Matches[2]) { $end = [long]$Matches[2] }; if ($start -lt 0 -or $start -ge $convertedInfo.Length) { Send-Json $stream @{ ok = $false; error = 'range not satisfiable' } 416 'Range Not Satisfiable'; continue }; if ($end -ge $convertedInfo.Length) { $end = $convertedInfo.Length - 1 }; $partial = $true }
                Send-FileResponse -Stream $stream -Path $convertedPath -ContentType 'video/mp4' -Start $start -Length ($end - $start + 1) -Total $convertedInfo.Length -Partial $partial; continue
            }
            if ($method -eq 'GET' -and $path -eq '/api/media') {
                $id = Get-QueryValue $uri 'id'; if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                $record = $script:RecordById[$id]; $filePath = Join-Path (Resolve-RootPath $script:Config.rootFolder) $record.id.Replace('/', [System.IO.Path]::DirectorySeparatorChar); $info = New-Object System.IO.FileInfo($filePath)
                $contentType = if ($script:MimeTypes.ContainsKey($record.ext)) { $script:MimeTypes[$record.ext] } else { 'application/octet-stream' }; $start = [long]0; $end = [long]($info.Length - 1); $partial = $false
                if ($rangeHeader -and $rangeHeader -match 'bytes=(\d+)-(\d*)$') { $start = [long]$Matches[1]; if ($Matches[2]) { $end = [long]$Matches[2] }; if ($start -lt 0 -or $start -ge $info.Length) { Send-HttpResponse $stream 416 'application/json' ([Text.Encoding]::UTF8.GetBytes('{}')) 'Range Not Satisfiable'; continue }; if ($end -ge $info.Length) { $end = $info.Length - 1 }; $partial = $true }
                Send-FileResponse -Stream $stream -Path $filePath -ContentType $contentType -Start $start -Length ($end - $start + 1) -Total $info.Length -Partial $partial; continue
            }
            if ($method -eq 'POST' -and $path -eq '/api/open') {
                $id = Get-QueryValue $uri 'id'
                if ($id) {
                    if (-not $script:RecordById.ContainsKey($id)) { Send-Json $stream @{ ok = $false; error = 'media not found' } 404 'Not Found'; continue }
                    $record = $script:RecordById[$id]; $filePath = Join-Path (Resolve-RootPath $script:Config.rootFolder) $record.id.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
                    try { try { Start-Process -FilePath $filePath } catch { Invoke-Item -LiteralPath $filePath }; Send-Json $stream @{ ok = $true; opened = $record.name; source = 'fixed-folder' } } catch { Send-Json $stream @{ ok = $false; error = $_.Exception.Message } 500 'Open Failed' }
                    continue
                }
                if ($contentLength -le 0 -or $contentLength -gt 8GB) { Send-Json $stream @{ ok = $false; error = 'invalid size' } 400 'Bad Request'; continue }
                $requestedName = [System.IO.Path]::GetFileName((Get-QueryValue $uri 'filename')); $safeName = [regex]::Replace($requestedName, '[\x00-\x1f<>:"/\\|?*]', '_').Trim().TrimEnd('.'); if ([string]::IsNullOrWhiteSpace($safeName)) { $safeName = 'opened-media' }
                $targetPath = Join-Path $openSession $safeName; $fileStream = [System.IO.File]::Open($targetPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                try { $remaining = $contentLength; $buffer = New-Object byte[] 81920; while ($remaining -gt 0) { $want = [int][Math]::Min([long]$buffer.Length, $remaining); $read = $stream.Read($buffer, 0, $want); if ($read -le 0) { throw 'Connection closed before upload completed.' }; $fileStream.Write($buffer, 0, $read); $remaining -= $read } } finally { $fileStream.Dispose() }
                try { Start-Process -FilePath $targetPath } catch { Invoke-Item -LiteralPath $targetPath }; Send-Json $stream @{ ok = $true; opened = $safeName; source = 'temporary-copy' }; continue
            }
            if ($method -eq 'GET' -and $staticFiles.ContainsKey($path)) {
                $definition = $staticFiles[$path]; $filePath = Join-Path $workspaceRoot $definition[0]
                if (Test-Path -LiteralPath $filePath -PathType Leaf) { Send-HttpResponse -Stream $stream -StatusCode 200 -ContentType $definition[1] -Body ([System.IO.File]::ReadAllBytes($filePath)) }
                else { Send-HttpResponse -Stream $stream -StatusCode 404 -ContentType 'text/plain; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes('Not found')) -Reason 'Not Found' }
                continue
            }
            Send-HttpResponse -Stream $stream -StatusCode 404 -ContentType 'text/plain; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes('Not found')) -Reason 'Not Found'
        } catch {
            try { [Console]::Error.WriteLine($_.Exception.ToString()) } catch { }
            try { if ($null -ne $stream) { Send-Json $stream @{ ok = $false; error = $_.Exception.Message } 500 'Internal Server Error' } } catch { }
        } finally { if ($null -ne $client) { $client.Close() } }
    }
} finally {
    $listener.Stop(); try { if (Test-Path -LiteralPath $sessionPath) { Remove-Item -LiteralPath $sessionPath -Force } } catch { }
}
