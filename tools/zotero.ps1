# zotero.ps1 - a small, safe Zotero helper for use with Claude Code on Windows.
#
# Safety design
#   * You type your API key ONCE, hidden, by double-clicking setup-windows.bat.
#     It is stored encrypted with Windows' own protection (DPAPI): only your
#     Windows user account on this computer can decrypt it. The same goes for
#     the optional OpenAlex key.
#   * Claude only runs commands like  .\zotero.cmd collections .  It never sees
#     the key and this script never prints it.
#   * Reading is always allowed. Anything that writes (add-doi, file, tag,
#     status, new-collection) shows a preview and writes only when you add
#     --yes. There is NO delete command.
#
# The Mac helper (tools/zotero-core.js) does the same: keep the two in step
# (same commands, same messages). The developer's tests compare their output.
#
# Needs only Windows PowerShell 5.1 (already on Windows 10 and 11).
# Run  .\zotero.cmd help  for the command list.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::Expect100Continue = $false
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$ZoteroApi   = 'https://api.zotero.org'
$OpenAlexApi = 'https://api.openalex.org'
$CrossrefApi = 'https://api.crossref.org'
$Root      = Split-Path -Parent $PSScriptRoot
$ProjCfg   = Join-Path $Root 'zotero.json'
$CacheName = '.zotero-cache.json'
$KeyDir    = Join-Path $env:USERPROFILE '.zotero-claude'
$KeyFile   = Join-Path $KeyDir 'key.dat'
$OaKeyFile = Join-Path $KeyDir 'openalex.dat'
$Utf8      = New-Object Text.UTF8Encoding $false

$StatusTags   = @('read-full', 'abstract-only', 'to-pull')
$KeyChars     = '23456789ABCDEFGHIJKLMNPQRSTUVWXYZ'
$WorkFields   = 'id,doi,display_name,publication_year,authorships,primary_location,cited_by_count,open_access,type'
$ValueOptions = @('--collection', '--tag', '--parent', '--style', '--format', '--from', '--to', '--type', '--limit', '--sort', '--min')
$ReadOnlyNote = 'Note: this project''s Zotero key can only read, so --yes will not work. Make the change by hand in Zotero, ' +
    'or give the key write access at https://www.zotero.org/settings/keys and run setup again.'
$OaBudget = 'OpenAlex''s free daily allowance is used up (without a key it is shared by everyone on this network). ' +
    'Get a free OpenAlex key at https://openalex.org/settings/api and add it by running setup again, or try again tomorrow.'

$Command = if ($args.Count -gt 0) { [string]$args[0] } else { 'help' }
$Rest    = @(if ($args.Count -gt 1) { $args[1..($args.Count - 1)] | ForEach-Object { [string]$_ } })

# ---------------------------------------------------------------- helpers
function Die([string]$Msg) { [Console]::Error.WriteLine($Msg); exit 1 }
function Say([string]$Line) { Write-Host $Line }
function Enc([string]$s) {
    # URL encoding (RFC 3986), the same as the Mac helper.
    $e = [uri]::EscapeDataString($s)
    foreach ($c in @('!', "'", '(', ')', '*')) { $e = $e.Replace($c, '%' + ([int][char]$c).ToString('X2')) }
    return $e
}
function Sort-Ordinal($Strings) {
    $a = [string[]]@($Strings)
    [Array]::Sort([Array]$a, [Collections.IComparer][StringComparer]::Ordinal)
    return ,$a
}
function In-Project([string]$Rel) {
    if ([IO.Path]::IsPathRooted($Rel)) { return $Rel }
    return (Join-Path $Root $Rel)
}
function Read-TextFile([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    return [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
}
function Write-TextFile([string]$Path, [string]$Text) { [IO.File]::WriteAllText($Path, $Text, $Utf8) }

function Read-Config {
    $t = Read-TextFile $ProjCfg
    if (-not $t) { return $null }
    return ($t | ConvertFrom-Json)
}
function Get-Library {
    if ($env:ZOTERO_LIBRARY) { return $env:ZOTERO_LIBRARY.Trim() }
    $cfg = Read-Config
    if ($cfg -and $cfg.library) { return [string]$cfg.library }
    Die 'No library chosen for this project. Double-click setup-windows.bat.'
}
function Test-ReadOnly { $cfg = Read-Config; return ($cfg -and ($cfg.write -is [bool]) -and -not $cfg.write) }
function Assert-Write {
    if (Test-ReadOnly) {
        Die ('This project''s Zotero key can only read, so nothing was changed. Make the change by hand in Zotero, ' +
            'or give the key write access at https://www.zotero.org/settings/keys and run setup again.')
    }
}

# ---------------------------------------------------------------- keys (never printed)
function Read-SavedKey([string]$File, [string]$What) {
    try {
        $sec = (Get-Content $File -Raw).Trim() | ConvertTo-SecureString
        $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
        try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
    } catch { Die "The saved $What key could not be read (it only works for the Windows account that saved it). Double-click setup-windows.bat again." }
}
function Save-Key([string]$File, [string]$Key) {
    New-Item -ItemType Directory -Force -Path $KeyDir | Out-Null
    ConvertTo-SecureString $Key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $File
}
$script:KeyCache = @{}
function Get-Key([string]$Kind = 'zotero') {
    if ($script:KeyCache.ContainsKey($Kind)) { return $script:KeyCache[$Kind] }
    $k = $null
    if ($Kind -eq 'zotero') {
        if ($env:ZOTERO_API_KEY) { $k = $env:ZOTERO_API_KEY.Trim() }
        elseif (Test-Path $KeyFile) { $k = Read-SavedKey $KeyFile 'Zotero' }
        else { Die 'No Zotero key found. Double-click setup-windows.bat to enter it (one time).' }
    } else {
        if ($env:OPENALEX_API_KEY) { $k = $env:OPENALEX_API_KEY.Trim() }
        elseif (Test-Path $OaKeyFile) { $k = Read-SavedKey $OaKeyFile 'OpenAlex' }
    }
    $script:KeyCache[$Kind] = $k
    return $k
}
function Has-Key([string]$Kind) {
    if ($Kind -eq 'zotero') { return ([bool]$env:ZOTERO_API_KEY -or (Test-Path $KeyFile)) }
    return ([bool]$env:OPENALEX_API_KEY -or (Test-Path $OaKeyFile))
}

# ---------------------------------------------------------------- web
# One web request. Never stops the script: Status 0 means no connection. Headers have lower-case names.
function Invoke-Http([string]$Method, [string]$Url, [string]$Auth, [hashtable]$Headers = @{}, [string]$Body = $null) {
    $resp = $null
    try {
        $req = [Net.HttpWebRequest]::Create($Url)
        $req.Method = $Method; $req.Timeout = 60000; $req.ReadWriteTimeout = 60000
        $req.UserAgent = 'zotero-claude-helper'
        if ($Auth -eq 'zotero') { $req.Headers.Add('Zotero-API-Key', (Get-Key 'zotero')) }
        elseif ($Auth -eq 'openalex') { $req.Headers.Add('Authorization', 'Bearer ' + (Get-Key 'openalex')) }
        foreach ($k in $Headers.Keys) {
            if ($k -eq 'Content-Type') { $req.ContentType = $Headers[$k] } else { $req.Headers.Add($k, $Headers[$k]) }
        }
        if ($null -ne $Body -and $Body -ne '') {
            $bytes = $Utf8.GetBytes($Body)
            $req.ContentLength = $bytes.Length
            $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
        }
        $resp = $req.GetResponse()
    } catch {
        $ex = $_.Exception
        while ($ex -and -not ($ex -is [Net.WebException]) -and $ex.InnerException) { $ex = $ex.InnerException }
        if ($ex -is [Net.WebException] -and $ex.Response) { $resp = $ex.Response }
        else { return [pscustomobject]@{ Status = 0; Headers = @{}; Text = '' } }
    }
    $h = @{}
    foreach ($name in $resp.Headers.AllKeys) { $h[$name.ToLower()] = $resp.Headers[$name] }
    $ms = New-Object IO.MemoryStream
    try { $resp.GetResponseStream().CopyTo($ms) } catch { }
    $status = [int]$resp.StatusCode
    $resp.Close()
    return [pscustomobject]@{ Status = $status; Headers = $h; Text = [Text.Encoding]::UTF8.GetString($ms.ToArray()) }
}

# Saves a download into the project; keeps it only if it really is a PDF.
function Save-Download([string]$Url, [string]$Rel) {
    $dest = In-Project $Rel
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
    $status = 0
    try {
        $req = [Net.HttpWebRequest]::Create($Url)
        $req.Timeout = 120000; $req.ReadWriteTimeout = 120000; $req.UserAgent = 'zotero-claude-helper'
        $resp = $req.GetResponse()
        $status = [int]$resp.StatusCode
        $fs = [IO.File]::Create($dest)
        try { $resp.GetResponseStream().CopyTo($fs) } finally { $fs.Close(); $resp.Close() }
    } catch {
        $ex = $_.Exception
        while ($ex -and -not ($ex -is [Net.WebException]) -and $ex.InnerException) { $ex = $ex.InnerException }
        if ($ex -is [Net.WebException] -and $ex.Response) { $status = [int]$ex.Response.StatusCode; $ex.Response.Close() } else { $status = 0 }
    }
    $isPdf = $false
    if ($status -gt 0 -and $status -lt 400 -and (Test-Path -LiteralPath $dest)) {
        $fs = [IO.File]::OpenRead($dest)
        try { $buf = New-Object byte[] 4; $n = $fs.Read($buf, 0, 4); $isPdf = ($n -eq 4 -and [Text.Encoding]::ASCII.GetString($buf) -ceq '%PDF') } finally { $fs.Close() }
    }
    if (-not $isPdf -and (Test-Path -LiteralPath $dest)) { Remove-Item -LiteralPath $dest -Force }
    return [pscustomobject]@{ Status = $status; IsPdf = $isPdf }
}

function Explain-Status([int]$Code) {
    switch ($Code) {
        403 { 'Zotero says this key is not allowed to do that (for example no write permission), or this computer blocks api.zotero.org.' }
        404 { 'Zotero cannot find that library for this key. The key may lack permission for this group: edit the key at https://www.zotero.org/settings/keys.' }
        429 { 'Too many requests. Wait a minute and try again.' }
        409 { 'The library changed while working. Try again.' }
        412 { 'The item changed since it was read. Try again.' }
        default { 'Unexpected response from Zotero.' }
    }
}

# Calls the Zotero API. Returns Status, Headers and Data (parsed JSON, or the text with -Text).
# Waits and retries (twice) when Zotero says there were too many requests.
function Invoke-Zotero {
    param([string]$Method, [string]$Path, $Body = $null, [hashtable]$Extra = @{}, [switch]$Raw, [switch]$Text, [switch]$Create)
    if (-not (Has-Key 'zotero')) { Die 'No Zotero key found. Double-click setup-windows.bat to enter it (one time).' }
    $h = @{ 'Zotero-API-Version' = '3' }
    foreach ($k in $Extra.Keys) { $h[$k] = $Extra[$k] }
    $json = $null
    if ($null -ne $Body) {
        $json = ConvertTo-Json -InputObject $Body -Depth 10 -Compress
        $h['Content-Type'] = 'application/json; charset=utf-8'
        if ($Create) { $h['Zotero-Write-Token'] = [guid]::NewGuid().ToString('N') }   # creating only (updates carry versions instead)
    }
    $attempt = 0
    while ($true) {
        $r = Invoke-Http $Method ($ZoteroApi + $Path) 'zotero' $h $json
        if ($r.Status -ne 429 -or $attempt -ge 2) { break }
        $wait = 0
        if (-not [int]::TryParse([string]$r.Headers['retry-after'], [ref]$wait)) { $wait = 5 }
        Start-Sleep -Seconds ([Math]::Max(0, [Math]::Min($wait, 30)))
        $attempt++
    }
    if ($r.Status -eq 0) { Die 'Could not reach api.zotero.org. Check your internet connection (or whether it is blocked here).' }
    if ($r.Status -ge 400 -and -not $Raw) { Die ("Zotero error $($r.Status). " + (Explain-Status $r.Status)) }
    $data = $null
    if ($r.Text -and $r.Status -lt 400) { $data = if ($Text) { $r.Text } else { $r.Text | ConvertFrom-Json } }
    return [pscustomobject]@{ Status = $r.Status; Headers = $r.Headers; Data = $data }
}

# Fetches every page (100 at a time) of a list endpoint.
function Get-All([string]$Lib, [string]$Path) {
    $all = New-Object Collections.ArrayList
    $start = 0
    while ($true) {
        $sep = if ($Path.Contains('?')) { '&' } else { '?' }
        $r = Invoke-Zotero GET "/$Lib$Path${sep}limit=100&start=$start"
        if ($r.Data) { foreach ($x in @($r.Data)) { [void]$all.Add($x) } }
        $start += 100
        $total = 0; [int]::TryParse([string]$r.Headers['total-results'], [ref]$total) | Out-Null
        if ($start -ge $total) { break }
    }
    return ,$all.ToArray()
}

function Norm-Doi([string]$d) {
    return ($d.Trim() -replace '^(https?://(dx\.)?doi\.org/|doi:)', '').ToLowerInvariant()
}
# Titles compared without case, accents, punctuation or extra spaces (letters of every script are kept).
function Norm-Title([string]$t) {
    $s = ([string]$t).Normalize([Text.NormalizationForm]::FormKD) -creplace '[\u0300-\u036f]', ''
    return ($s.ToLowerInvariant() -creplace '[^\p{L}\p{N}]+', ' ').Trim()
}
function Ascii-Name([string]$s) { return (([string]$s).Normalize([Text.NormalizationForm]::FormKD) -creplace '[^A-Za-z]', '') }
function Clean-Text($s) { return [Net.WebUtility]::HtmlDecode(([string]$s -replace '<[^>]+>', '')).Replace([string][char]0x2010, '-') }
function Stop-Text([string]$s) { if ($s -match '[.?!]$') { return $s } else { return "$s." } }   # ends a sentence without doubling its full stop
function Is-Doi([string]$n) { return ($n -match '^10\.\S+/\S+$') }

# ---------------------------------------------------------------- local index of the library (.zotero-cache.json)
# Keeps the fields the commands need. Updated on every use: Zotero says which items changed (format=versions),
# and only those are downloaded again.
function Copy-Tags($Tags) {
    return ,@(@($Tags) | Where-Object { $null -ne $_ } | ForEach-Object {
        $o = [ordered]@{ tag = [string]$_.tag }
        if ($null -ne $_.type) { $o.type = [int]$_.type }
        $o
    })
}
function Slim($i) {
    $d = $i.data
    $c = @($d.creators | Where-Object { $null -ne $_ })
    $who = ''
    if ($c.Count -gt 0) { $who = if ($c[0].lastName) { [string]$c[0].lastName } else { [string]$c[0].name } }
    $yr = if ([string]$d.date -match '\d{4}') { $Matches[0] } else { '' }
    return [ordered]@{
        key = [string]$i.key; version = [long]$i.version; itemType = [string]$d.itemType; title = [string]$d.title
        creator = $who; year = $yr; DOI = [string]$d.DOI
        collections = @(@($d.collections) | Where-Object { $_ } | ForEach-Object { [string]$_ })
        tags = (Copy-Tags $d.tags)
    }
}
function Sync-Cache([string]$Lib) {
    $path = Join-Path $Root $CacheName
    $items = @{}
    $text = Read-TextFile $path
    if ($text) {
        try {
            $c = $text | ConvertFrom-Json
            if ($c -and $c.library -ceq $Lib -and $c.items) { foreach ($p in $c.items.PSObject.Properties) { $items[$p.Name] = $p.Value } }
        } catch { $items = @{} }
    }
    if ($items.Count -eq 0) {
        foreach ($i in (Get-All $Lib '/items/top')) { $items[[string]$i.key] = Slim $i }
    } else {
        $v = (Invoke-Zotero GET "/$Lib/items/top?format=versions").Data
        $order = @(); $vmap = @{}
        if ($v) { foreach ($p in $v.PSObject.Properties) { $order += $p.Name; $vmap[$p.Name] = [long]$p.Value } }
        foreach ($k in @($items.Keys)) { if (-not $vmap.ContainsKey($k)) { $items.Remove($k) } }
        $changed = @($order | Where-Object { -not $items.ContainsKey($_) -or [long]$items[$_].version -ne $vmap[$_] })
        for ($i = 0; $i -lt $changed.Count; $i += 50) {
            $batch = $changed[$i..([Math]::Min($i + 50, $changed.Count) - 1)] -join ','
            foreach ($it in @((Invoke-Zotero GET "/$Lib/items?itemKey=$batch").Data)) {
                if ($it -and $vmap.ContainsKey([string]$it.key)) { $items[[string]$it.key] = Slim $it }
            }
        }
    }
    Write-TextFile $path (ConvertTo-Json -InputObject @{ library = $Lib; items = $items } -Depth 6 -Compress)
    return $items
}
function Sorted-Items([hashtable]$Items) {
    $list = @($Items.Values)
    if ($list.Count -eq 0) { return ,@() }
    $keys = [string[]]@($list | ForEach-Object {
        ([string]$_.creator).ToLowerInvariant() + [char]1 + [string]$_.year + [char]1 + ([string]$_.title).ToLowerInvariant() + [char]1 + [string]$_.key })
    $arr = [object[]]$list
    [Array]::Sort([Array]$keys, [Array]$arr, [Collections.IComparer][StringComparer]::Ordinal)
    return ,$arr
}
function Doi-Index([hashtable]$Items) {
    $m = @{}
    foreach ($k in $Items.Keys) { if ($Items[$k].DOI) { $m[(Norm-Doi $Items[$k].DOI)] = $k } }
    return $m
}
function Title-Index([hashtable]$Items) {
    $m = @{}
    foreach ($k in $Items.Keys) { $t = Norm-Title $Items[$k].title; if ($t -and -not $m.ContainsKey($t)) { $m[$t] = $k } }
    return $m
}
function Item-Label($it) {
    $t = [string]$it.title; if ($t.Length -gt 70) { $t = $t.Substring(0, 70) }
    return "$($it.creator) ($($it.year))  $t"
}
function Has-Tag($it, [string]$Tag) { return (@(@($it.tags) | ForEach-Object { [string]$_.tag }) -ccontains $Tag) }

# ---------------------------------------------------------------- arguments and collections
function Parse-Args($List) {
    $words = New-Object Collections.Generic.List[string]
    $unique = New-Object Collections.Generic.List[string]
    $flags = New-Object 'Collections.Generic.Dictionary[string,bool]'
    $opts = @{}
    for ($i = 0; $i -lt $List.Count; $i++) {
        if ($ValueOptions -ccontains $List[$i]) { $opts[$List[$i]] = if ($i + 1 -lt $List.Count) { $List[$i + 1] } else { '' }; $i++; continue }
        if ($List[$i].StartsWith('--')) { $flags[$List[$i]] = $true; continue }
        $words.Add($List[$i])
        if (-not $unique.Contains($List[$i])) { $unique.Add($List[$i]) }
    }
    return [pscustomobject]@{ Words = $words.ToArray(); Unique = $unique.ToArray(); Opts = $opts; Flags = $flags; Yes = $flags.ContainsKey('--yes') }
}
function Get-Collections([string]$Lib) { return ,(Get-All $Lib '/collections') }
function Collection-Names($Cols) { $n = @{}; foreach ($c in $Cols) { $n[[string]$c.key] = [string]$c.data.name }; return $n }
function Collection-Label([hashtable]$Names, $Keys) { return (@(@($Keys) | Where-Object { $_ } | ForEach-Object { if ($Names.ContainsKey($_)) { $Names[$_] } else { $_ } }) -join ', ') }

# Reads items by key, 50 per request. Returns key -> item; keys that do not exist are simply absent.
function Fetch-Items([string]$Lib, $Keys) {
    $found = @{}
    $ok = @(@($Keys) | Where-Object { $_ -cmatch '^[A-Z0-9]{8}$' })
    for ($i = 0; $i -lt $ok.Count; $i += 50) {
        $batch = $ok[$i..([Math]::Min($i + 50, $ok.Count) - 1)] -join ','
        foreach ($it in @((Invoke-Zotero GET "/$Lib/items?itemKey=$batch").Data)) { if ($it) { $found[[string]$it.key] = $it } }
    }
    return $found
}
# Changes up to 50 objects per request. Each object has its key, its version and only the fields to change (Zotero leaves the
# others as they are). An object changed by someone else since it was read is refused by Zotero and reported here.
function Batch-Write([string]$Lib, [string]$Kind, $Objects, [scriptblock]$Done) {
    for ($i = 0; $i -lt $Objects.Count; $i += 50) {
        $batch = @($Objects[$i..([Math]::Min($i + 50, $Objects.Count) - 1)])
        $r = Invoke-Zotero POST "/$Lib/$Kind" -Body $batch
        $failed = if ($r.Data -and $r.Data.failed) { $r.Data.failed } else { $null }
        for ($j = 0; $j -lt $batch.Count; $j++) {
            $f = if ($failed) { $failed.PSObject.Properties["$j"] } else { $null }
            if ($f) {
                $extra = if ([int]$f.Value.code -eq 412) { ' (it changed in the meantime; run the command again)' } else { '' }
                Say ("FAILED $($batch[$j].key) : $([string]$f.Value.message)$extra")
            } else { Say (& $Done $batch[$j]) }
        }
    }
}
# Accepts a collection key or its exact name (any case).
function Resolve-Collection($Cols, [string]$Value) {
    foreach ($c in $Cols) { if ([string]$c.key -ceq $Value) { return $c } }
    $byName = @($Cols | Where-Object { ([string]$_.data.name).ToLowerInvariant() -ceq $Value.ToLowerInvariant() })
    if ($byName.Count -eq 1) { return $byName[0] }
    if ($byName.Count -gt 1) { Die ("Several collections are named `"$Value`": " + (@($byName | ForEach-Object { $_.key }) -join ', ') + '. Use the key.') }
    Die "No collection with the key or name `"$Value`" in this library. Run: collections"
}

# ---------------------------------------------------------------- Crossref
function Get-CrossrefItem([string]$Doi) {
    # Encode each part of the DOI but keep the slashes (DOIs can contain # ? ; < > that break a URL).
    $path = ($Doi -split '/' | ForEach-Object { Enc $_ }) -join '/'
    $r = Invoke-Http GET ($CrossrefApi + '/works/' + $path) $null
    if ($r.Status -ne 200) { Die "Crossref has no record for DOI $Doi. Not adding it." }
    $m = ($r.Text | ConvertFrom-Json).message
    if (-not $m.title -or -not @($m.title)[0]) { Die "Crossref's record for DOI $Doi has no title. Not adding it; add it by hand in Zotero." }
    $creators = @()
    foreach ($role in @('author', 'editor')) {
        foreach ($a in @($m.$role)) {
            if ($a.family) { $creators += @{ creatorType = $role; firstName = [string]$a.given; lastName = [string]$a.family } }
            elseif ($a.name) { $creators += @{ creatorType = $role; name = [string]$a.name } }
        }
    }
    $item = [ordered]@{
        title    = (Clean-Text @($m.title)[0])
        creators = $creators
        date     = [string]$m.issued.'date-parts'[0][0]
        DOI      = [string]$m.DOI
        url      = 'https://doi.org/' + $m.DOI
        pages    = ([string]$m.page).Replace('-', [string][char]0x2013)
    }
    $cont = if ($m.'container-title') { Clean-Text $m.'container-title'[0] } else { '' }
    switch ($m.type) {
        'journal-article' {
            $item.itemType = 'journalArticle'; $item.publicationTitle = $cont
            $item.volume = [string]$m.volume; $item.issue = [string]$m.issue
        }
        'book-chapter' {
            $item.itemType = 'bookSection'; $item.bookTitle = $cont
            if ($m.publisher) { $item.publisher = [string]$m.publisher }
        }
        'proceedings-article' {
            $item.itemType = 'conferencePaper'; $item.proceedingsTitle = $cont
        }
        'posted-content' {
            if ($m.subtype -and $m.subtype -ne 'preprint') { Die "DOI $Doi is posted content of type '$($m.subtype)', not a preprint. Add it by hand in Zotero." }
            $item.itemType = 'preprint'
            $item.repository = if ($m.'group-title') { [string]$m.'group-title' } elseif ($m.institution) { [string]@($m.institution)[0].name } else { [string]$m.publisher }
            $item.Remove('pages')
        }
        { $_ -in 'book', 'monograph', 'edited-book', 'reference-book' } {
            $item.itemType = 'book'; $item.publisher = [string]$m.publisher
            if ($m.'publisher-location') { $item.place = [string]$m.'publisher-location' }
            if ($m.ISBN) { $item.ISBN = [string]@($m.ISBN)[0] }
            if ($cont) { $item.series = $cont }
            $item.Remove('pages')
        }
        default { Die "DOI $Doi is a '$($m.type)'; this tool handles journal articles, book chapters, conference papers, preprints and books. Add it by hand in Zotero." }
    }
    return $item
}

# ---------------------------------------------------------------- OpenAlex (search, citations, open-access copies)
# -Soft: a failure is returned as .Error instead of stopping the command.
function Invoke-OpenAlex([string]$Path, [switch]$Allow404, [switch]$Soft) {
    $auth = if (Has-Key 'openalex') { 'openalex' } else { $null }
    $r = Invoke-Http GET ($OpenAlexApi + $Path) $auth
    $msg = ''
    if ($r.Status -eq 0) { $msg = 'Could not reach api.openalex.org. Check your internet connection (or whether it is blocked here).' }
    elseif ($r.Status -eq 429) { $msg = $OaBudget }
    elseif ($r.Status -eq 404 -and $Allow404) { return $null }
    elseif ($r.Status -ge 400) { $msg = "OpenAlex error $($r.Status)." }
    if ($msg) { if ($Soft) { return [pscustomobject]@{ Error = $msg; Data = $null; Headers = @{} } }; Die $msg }
    return [pscustomobject]@{ Error = ''; Data = ($r.Text | ConvertFrom-Json); Headers = $r.Headers }
}
# Looks works up by DOI (normalised): 50 per request; a DOI with , or | (which cannot go in a filter) on its own.
function Works-ForDois($Dois, [string]$Fields, [switch]$Soft) {
    $want = @{}; foreach ($d in $Dois) { $want[$d] = $true }
    $found = @{}; $last = $null
    $batchable = @($Dois | Where-Object { $_ -notmatch '[,|]' })
    for ($i = 0; $i -lt $batchable.Count; $i += 50) {
        $part = @($batchable[$i..([Math]::Min($i + 50, $batchable.Count) - 1)] | ForEach-Object { Enc $_ }) -join '%7C'
        $last = Invoke-OpenAlex "/works?filter=doi:$part&per_page=100&select=$Fields" -Soft:$Soft
        if ($last.Error) { return [pscustomobject]@{ Found = $found; Last = $null; Error = $last.Error } }
        foreach ($w in @(@($last.Data.results) | Where-Object { $null -ne $_ })) {
            $d = Work-Doi $w
            if ($d -and $want.ContainsKey($d) -and -not $found.ContainsKey($d)) { $found[$d] = $w }
        }
    }
    foreach ($d in @($Dois | Where-Object { $_ -match '[,|]' })) {
        $r = Invoke-OpenAlex ('/works/doi:' + (Enc $d) + "?select=$Fields") -Allow404 -Soft:$Soft
        if ($r -and $r.Error) { return [pscustomobject]@{ Found = $found; Last = $null; Error = $r.Error } }
        if ($r) { $found[$d] = $r.Data }
    }
    return [pscustomobject]@{ Found = $found; Last = $last; Error = '' }
}
# The items to work on: those in --collection (in list order), then the keys given (unknown keys reported).
function Item-KeysFor([string]$Lib, [hashtable]$Items, $A) {
    $keys = New-Object Collections.Generic.List[string]
    $script:CollectionName = ''
    if ($A.Opts['--collection']) {
        $coll = Resolve-Collection (Get-Collections $Lib) $A.Opts['--collection']
        $script:CollectionName = [string]$coll.data.name
        foreach ($it in (Sorted-Items $Items)) {
            if ($it.itemType -cne 'note' -and $it.itemType -cne 'attachment' -and (@($it.collections) -ccontains [string]$coll.key)) { $keys.Add([string]$it.key) }
        }
    }
    foreach ($k in $A.Unique) {
        if ($keys.Contains($k)) { continue }
        if ($Items.ContainsKey($k)) { $keys.Add($k) } else { Say "NOT FOUND $k : no item with this key in the library" }
    }
    return ,$keys.ToArray()
}
# Which of these items OpenAlex marks as retracted.
function Retraction-Check([hashtable]$Items, $Keys, [switch]$Soft) {
    $byDoi = @{}
    $dois = New-Object Collections.Generic.List[string]
    $noDoi = New-Object Collections.Generic.List[string]
    foreach ($k in $Keys) {
        $d = Norm-Doi $Items[$k].DOI
        if (-not $d) { $noDoi.Add($k) } elseif (-not $byDoi.ContainsKey($d)) { $byDoi[$d] = $k; $dois.Add($d) }
    }
    $lk = Works-ForDois $dois 'id,doi,is_retracted' -Soft:$Soft
    if ($lk.Error) { return [pscustomobject]@{ Error = $lk.Error } }
    $checked = New-Object Collections.Generic.List[string]
    $notFound = New-Object Collections.Generic.List[string]
    $retracted = New-Object Collections.Generic.List[string]
    foreach ($d in $dois) {
        if (-not $lk.Found.ContainsKey($d)) { $notFound.Add($byDoi[$d]); continue }
        $checked.Add($byDoi[$d])
        if ($lk.Found[$d].is_retracted -eq $true) { $retracted.Add($byDoi[$d]) }
    }
    return [pscustomobject]@{ Error = ''; Checked = $checked.ToArray(); NoDoi = $noDoi.ToArray(); NotFound = $notFound.ToArray(); Retracted = $retracted.ToArray(); Last = $lk.Last }
}
function Retracted-Line([hashtable]$Items, [string]$K) { return "RETRACTED          $K  $(Item-Label $Items[$K])  $(Doi-Link (Norm-Doi $Items[$K].DOI))" }

# Every OpenAlex search is added to notes/searches.md (a file only the helper writes), for the review's search record.
$SearchLog = 'notes/searches.md'
$SearchLogHead = (@('# Searches', '',
    'Every OpenAlex search run through the Zotero helper, added automatically (newest last). Do not edit the rows; record notes, and searches in other databases, in search_log.md.',
    '', '| Date | Source | Query (as sent) | Filters | Results | Shown |', '|---|---|---|---|---|---|', '') -join "`n")
function Log-Search($Cells) {
    $when = (Get-Date).ToString('yyyy-MM-dd HH:mm', [Globalization.CultureInfo]::InvariantCulture)
    $row = '| ' + ((@(@($when) + @($Cells)) | ForEach-Object { ((([string]$_) -replace '\|', '\|') -replace '\s+', ' ').Trim() }) -join ' | ') + ' |'
    $path = In-Project $SearchLog
    $text = Read-TextFile $path
    if ($null -eq $text -or -not $text.Trim()) { $text = $SearchLogHead } elseif (-not $text.EndsWith("`n")) { $text += "`n" }
    try { Write-TextFile $path ($text + $row + "`n") } catch { }   # no notes folder: not recorded
}
function Short-Id($id) { return ([string]$id -replace '^https://openalex\.org/', '') }
function Work-Doi($w) { if ($w.doi) { return (Norm-Doi $w.doi) } else { return '' } }
function Last-Name($n) { $p = @(([string]$n).Trim() -split '\s+'); return $p[$p.Count - 1] }
function Format-Work($w, [int]$N, [hashtable]$Dois) {
    $names = @(@($w.authorships) | Where-Object { $null -ne $_ } | ForEach-Object { Last-Name $_.author.display_name })
    $authors = if ($names.Count -gt 3) { ($names[0..2] -join ', ') + ' et al.' } else { $names -join ', ' }
    if (-not $authors) { $authors = '(no author)' }
    $venue = if ($w.primary_location -and $w.primary_location.source) { [string]$w.primary_location.source.display_name } else { '' }
    $oa = if ($w.open_access -and $w.open_access.is_oa) { ', open access' } else { '' }
    $doi = Work-Doi $w
    $id = if ($doi) { "doi:$doi" } else { 'openalex:' + (Short-Id $w.id) }
    $inLib = if ($doi -and $Dois.ContainsKey($doi)) { "  [IN LIBRARY $($Dois[$doi])]" } else { '' }
    $v = if ($venue) { " $venue." } else { '' }
    return "$N. $authors ($([string]$w.publication_year)). $(Stop-Text (Clean-Text $w.display_name))$v $([string]$w.type), cited $([string]$w.cited_by_count)$oa. $id$inLib"
}
function Searches-Left([hashtable]$H) {
    $left = 0
    if (-not [int]::TryParse([string]$H['x-ratelimit-remaining'], [ref]$left)) { return '' }
    return " (OpenAlex searches left today: about $([Math]::Floor($left / 10)))"
}
function Get-Limit($A, [int]$Default, [int]$Max) {
    if (-not $A.Opts.ContainsKey('--limit')) { return $Default }
    $n = 0
    if ($A.Opts['--limit'] -match '^[0-9]+$') { [void][int]::TryParse($A.Opts['--limit'], [ref]$n) }
    if ($n -lt 1 -or $n -gt $Max) { Die "--limit must be a number from 1 to $Max." }
    return $n
}
function Library-DoisIfAvailable {
    $cfg = Read-Config
    if (-not $cfg -or -not $cfg.library -or -not (Has-Key 'zotero')) { return @{} }
    return (Doi-Index (Sync-Cache ([string]$cfg.library)))
}
function Work-ByDoi([string]$Doi, [string]$Fields) {
    $w = Invoke-OpenAlex ('/works/doi:' + (Enc (Norm-Doi $Doi)) + '?select=' + $Fields) -Allow404
    if (-not $w) { Die "OpenAlex has no record for DOI $(Norm-Doi $Doi)." }
    return $w.Data
}

# ---------------------------------------------------------------- commands
function Cmd-Test {
    $lib = Get-Library
    $r = Invoke-Zotero GET "/$lib/items/top?limit=1"
    Say "OK (HTTP $($r.Status)). Library $lib has $($r.Headers['total-results']) top-level items."
}

function Cmd-Collections {
    $lib = Get-Library
    foreach ($c in (Get-Collections $lib)) {
        $sub = if ($c.data.parentCollection) { "  (inside $($c.data.parentCollection))" } else { '' }
        Say ("{0}  {1}  [{2} items]{3}" -f $c.key, $c.data.name, $c.meta.numItems, $sub)
    }
}

function Cmd-List {
    $lib = Get-Library; $a = Parse-Args $Rest
    $coll = if ($a.Opts['--collection']) { (Resolve-Collection (Get-Collections $lib) $a.Opts['--collection']).key } else { $null }
    $tag = if ($a.Opts['--tag']) { $a.Opts['--tag'] } else { $null }
    foreach ($it in (Sorted-Items (Sync-Cache $lib))) {
        if ($coll -and -not (@($it.collections) -ccontains $coll)) { continue }
        if ($tag -and -not (Has-Tag $it $tag)) { continue }
        $t = [string]$it.title; if ($t.Length -gt 90) { $t = $t.Substring(0, 90) }
        $names = @(@($it.tags) | ForEach-Object { [string]$_.tag })
        $tags = if ($names.Count) { ' [' + ($names -join ', ') + ']' } else { '' }
        Say "$($it.key)  $($it.creator) ($($it.year))  $t  $($it.DOI)$tags"
    }
}

# DOIs and titles (for items without a DOI).
function Cmd-Has {
    if ($Rest.Count -eq 0) { Die 'Usage: has DOI-or-title [DOI-or-title ...]' }
    $items = Sync-Cache (Get-Library)
    $dois = Doi-Index $items; $titles = Title-Index $items
    $sorted = $null
    foreach ($q in $Rest) {
        $n = Norm-Doi $q
        if (Is-Doi $n) {
            if ($dois.ContainsKey($n)) { Say "IN LIBRARY $($dois[$n])  $q" } else { Say "MISSING      $q" }
            continue
        }
        $t = Norm-Title $q
        if ($t -and $titles.ContainsKey($t)) { Say "IN LIBRARY $($titles[$t])  $q"; continue }
        if ($t.Length -ge 20) {
            if (-not $sorted) { $sorted = Sorted-Items $items }
            $similar = $null
            foreach ($it in $sorted) {
                $x = Norm-Title $it.title
                if ($x.Length -ge 20 -and ($x.Contains($t) -or $t.Contains($x))) { $similar = $it; break }
            }
            if ($similar) { Say "SIMILAR    $($similar.key)  $q  (library: $($similar.title))"; continue }
        }
        Say "MISSING      $q"
    }
}

function Cmd-AddDoi {
    $lib = Get-Library; $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0) { Die 'Usage: add-doi DOI [DOI ...] [--collection KEY-or-name] [--yes]' }
    $coll = if ($a.Opts['--collection']) { (Resolve-Collection (Get-Collections $lib) $a.Opts['--collection']).key } else { $null }
    $items = Sync-Cache $lib
    $dois = Doi-Index $items; $titles = Title-Index $items
    $plan = @()
    foreach ($d in $a.Words) {
        $n = Norm-Doi $d
        if ($dois.ContainsKey($n)) {
            $hint = if ($coll) { "  (to put it in the collection: file $($dois[$n]) --collection $coll)" } else { '' }
            Say "SKIP (already in library, $($dois[$n])): $d$hint"; continue
        }
        $it = Get-CrossrefItem $n
        $tn = Norm-Title $it.title
        if ($titles.ContainsKey($tn)) {
            $same = $titles[$tn]
            $hint = if ($coll) { "  (to put it in the collection: file $same --collection $coll)" } else { '' }
            Say "SKIP (same title already in library, $same): $d$hint"; continue
        }
        if ($coll) { $it.collections = @($coll) }
        $plan += $it
        $au = (($it.creators | Select-Object -First 6 | ForEach-Object { if ($_.lastName) { $_.lastName } else { $_.name } }) -join ', ')
        $src = @($it.publicationTitle, $it.bookTitle, $it.proceedingsTitle, $it.repository, $it.publisher) | Where-Object { $_ } | Select-Object -First 1
        $vol = if ($it.volume) { " $($it.volume)" + $(if ($it.issue) { "($($it.issue))" } else { '' }) } else { '' }
        $pg = if ($it.pages) { ", $($it.pages)" } else { '' }
        Say "PLAN [$($it.itemType)]: $au ($($it.date)). $(Stop-Text $it.title) $src$vol$pg. doi:$($it.DOI)"
    }
    if ($plan.Count -eq 0) { return }
    $doiList = (@($plan | ForEach-Object { $_.DOI }) -join ' ')
    if (-not $a.Yes) {
        Say ''
        if (Test-ReadOnly) {
            Say 'Note: this project''s Zotero key can only read, so --yes will not work. To add these yourself: in Zotero, click the'
            Say "magic wand (Add Item by Identifier) and paste: $doiList"
            return
        }
        Say 'Preview only - nothing was written. Check the records above, then repeat the command with --yes.'
        return
    }
    if (Test-ReadOnly) { Die ('This project''s Zotero key can only read, so nothing was added. To add these yourself: in Zotero, click the magic wand ' +
        "(Add Item by Identifier) and paste: $doiList") }
    $r = Invoke-Zotero POST "/$lib/items" -Body @($plan) -Create
    $ok = @($r.Data.successful.PSObject.Properties).Count; $bad = @($r.Data.failed.PSObject.Properties).Count
    Say "Written: $ok; failed: $bad"
    foreach ($f in $r.Data.failed.PSObject.Properties) { Say "  failed: $($f.Value.message)" }
}

# Puts existing items into a collection (never removes them from other collections; makes no copies).
function Cmd-File {
    $a = Parse-Args $Rest
    if (-not $a.Opts['--collection'] -or $a.Words.Count -eq 0) { Die 'Usage: file ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $coll = [string](Resolve-Collection $cols $a.Opts['--collection']).key
    $names = Collection-Names $cols
    Say "Collection $coll : $($names[$coll])"
    $items = Fetch-Items $lib $a.Unique
    $plan = @()
    foreach ($k in $a.Unique) {
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        $d = $items[$k].data
        if ($d.parentItem) { Say "SKIP $k : a note or attachment, not a top-level item (file its parent item instead)"; continue }
        $current = @(@($d.collections) | Where-Object { $_ } | ForEach-Object { [string]$_ })
        if ($current -ccontains $coll) { Say "ALREADY THERE $k : $($d.title)"; continue }
        $label = Collection-Label $names $current
        if (-not $label) { $label = '(unfiled)' }
        Say "PLAN $k : $($d.title)"
        Say "     now in: $label"
        $plan += [ordered]@{ key = $k; version = [long]$items[$k].version; collections = [string[]](@($current) + $coll) }
    }
    if ($plan.Count -eq 0) { return }
    if (-not $a.Yes) {
        Say ''
        if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to file these items.' }
        return
    }
    Assert-Write
    Batch-Write $lib 'items' $plan { param($p) "Filed $($p.key)" }
}

# Takes items out of one collection. They stay in the library and in their other collections.
function Cmd-Unfile {
    $a = Parse-Args $Rest
    if (-not $a.Opts['--collection'] -or $a.Words.Count -eq 0) { Die 'Usage: unfile ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $coll = [string](Resolve-Collection $cols $a.Opts['--collection']).key
    $names = Collection-Names $cols
    Say "Collection $coll : $($names[$coll])"
    $items = Fetch-Items $lib $a.Unique
    $plan = @()
    foreach ($k in $a.Unique) {
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        $d = $items[$k].data
        if ($d.parentItem) { Say "SKIP $k : a note or attachment, not a top-level item (unfile its parent item instead)"; continue }
        $current = @(@($d.collections) | Where-Object { $_ } | ForEach-Object { [string]$_ })
        if (-not ($current -ccontains $coll)) { Say "NOT THERE $k : $($d.title)"; continue }
        $remaining = @($current | Where-Object { $_ -cne $coll })
        $label = Collection-Label $names $remaining
        if (-not $label) { $label = '(no collection: it stays in the library, under Unfiled Items)' }
        Say "PLAN $k : $($d.title)"
        Say "     stays in: $label"
        $plan += [ordered]@{ key = $k; version = [long]$items[$k].version; collections = [string[]]$remaining }
    }
    if ($plan.Count -eq 0) { return }
    if (-not $a.Yes) {
        Say ''
        if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to take these items out of the collection.' }
        return
    }
    Assert-Write
    Batch-Write $lib 'items' $plan { param($p) "Unfiled $($p.key)" }
}

# Moves items from one collection to another (their other collections stay).
function Cmd-Move {
    $a = Parse-Args $Rest
    if (-not $a.Opts['--from'] -or -not $a.Opts['--to'] -or $a.Words.Count -eq 0) { Die 'Usage: move ITEMKEY [ITEMKEY ...] --from KEY-or-name --to KEY-or-name [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $names = Collection-Names $cols
    $from = [string](Resolve-Collection $cols $a.Opts['--from']).key
    $to = [string](Resolve-Collection $cols $a.Opts['--to']).key
    if ($from -ceq $to) { Die '--from and --to are the same collection.' }
    Say "From $from : $($names[$from])   To $to : $($names[$to])"
    $items = Fetch-Items $lib $a.Unique
    $plan = @()
    foreach ($k in $a.Unique) {
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        $d = $items[$k].data
        if ($d.parentItem) { Say "SKIP $k : a note or attachment, not a top-level item (move its parent item instead)"; continue }
        $current = @(@($d.collections) | Where-Object { $_ } | ForEach-Object { [string]$_ })
        if (-not ($current -ccontains $from)) { Say "NOT IN $($names[$from]) $k : $($d.title)  (to add it: file $k --collection $to)"; continue }
        $after = @($current | Where-Object { $_ -cne $from })
        if (-not ($after -ccontains $to)) { $after += $to }
        Say "PLAN $k : $($d.title)"
        Say ("     " + (Collection-Label $names $current) + "  ->  " + (Collection-Label $names $after))
        $plan += [ordered]@{ key = $k; version = [long]$items[$k].version; collections = [string[]]$after }
    }
    if ($plan.Count -eq 0) { return }
    if (-not $a.Yes) {
        Say ''
        if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to move these items.' }
        return
    }
    Assert-Write
    Batch-Write $lib 'items' $plan { param($p) "Moved $($p.key)" }
}

# Adds tags (never removes any).
function Cmd-Tag {
    $lib = Get-Library; $a = Parse-Args $Rest
    if ($a.Words.Count -lt 2) { Die 'Usage: tag ITEMKEY tag [tag ...] [--yes]' }
    $key = $a.Words[0]; $wanted = @($a.Words[1..($a.Words.Count - 1)])
    $r = Invoke-Zotero GET "/$lib/items/$key"
    $existing = @(@($r.Data.data.tags) | Where-Object { $null -ne $_ })
    $names = @($existing | ForEach-Object { [string]$_.tag })
    $add = @($wanted | Where-Object { $names -cnotcontains $_ })
    Say "Item $key : $($r.Data.data.title)"
    Say ("  current tags: " + ($(if ($names.Count) { $names -join ', ' } else { '(none)' })))
    Say ("  would add:    " + ($(if ($add.Count) { $add -join ', ' } else { '(nothing new)' })))
    if ($add.Count -eq 0) { return }
    if (-not $a.Yes) { if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - repeat with --yes to apply.' }; return }
    Assert-Write
    # Keep each existing tag exactly as it is (including its type: automatic tags must stay automatic).
    $tags = (Copy-Tags $existing) + @($add | ForEach-Object { @{ tag = $_ } })
    $null = Invoke-Zotero PATCH "/$lib/items/$key" -Body @{ tags = $tags } -Extra @{ 'If-Unmodified-Since-Version' = [string]$r.Data.version }
    Say 'Tags added.'
}

# Sets the reading status: one of the three status tags replaces the others; every other tag stays.
function Cmd-Status {
    $a = Parse-Args $Rest
    $status = if ($a.Words.Count -gt 0) { $a.Words[0] } else { '' }
    if (-not ($StatusTags -ccontains $status) -or $a.Words.Count -lt 2) { Die 'Usage: status read-full|abstract-only|to-pull ITEMKEY [ITEMKEY ...] [--yes]' }
    $lib = Get-Library
    $unique = (Parse-Args @($a.Words[1..($a.Words.Count - 1)])).Unique
    $items = Fetch-Items $lib $unique
    $plan = @()
    foreach ($k in $unique) {
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        $d = $items[$k].data
        $tags = @(@($d.tags) | Where-Object { $null -ne $_ })
        $current = @($tags | ForEach-Object { [string]$_.tag } | Where-Object { $StatusTags -ccontains $_ })
        if ($current.Count -eq 1 -and $current[0] -ceq $status) { Say "ALREADY $status $k : $($d.title)"; continue }
        Say "PLAN $k : $($d.title)"
        Say ("     status: " + $(if ($current.Count) { $current -join ', ' } else { '(none)' }) + " -> $status")
        $others = (Copy-Tags @($tags | Where-Object { -not ($StatusTags -ccontains [string]$_.tag) }))
        $plan += [ordered]@{ key = $k; version = [long]$items[$k].version; tags = @($others + @(@{ tag = $status })) }
    }
    if ($plan.Count -eq 0) { return }
    if (-not $a.Yes) {
        Say ''
        if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to apply.' }
        return
    }
    Assert-Write
    Batch-Write $lib 'items' $plan { param($p) "Set $($p.key) to $status" }
}

function Collection-Place([hashtable]$Names, $ParentKey) { if ($ParentKey) { return "inside $($Names[[string]$ParentKey])" } else { return 'top level' } }
function Sibling-Clash($Cols, [string]$Self, $ParentKey, [string]$Name) {
    foreach ($c in $Cols) {
        $pc = if ($c.data.parentCollection) { [string]$c.data.parentCollection } else { $false }
        $same = if ($ParentKey) { $pc -is [string] -and $pc -ceq [string]$ParentKey } else { $pc -is [bool] }
        if ([string]$c.key -cne $Self -and $same -and ([string]$c.data.name).ToLowerInvariant() -ceq $Name.ToLowerInvariant()) { return $c }
    }
    return $null
}

# Renames a collection.
function Cmd-RenameCollection {
    $a = Parse-Args $Rest
    $name = if ($a.Words.Count -gt 1) { (@($a.Words[1..($a.Words.Count - 1)]) -join ' ').Trim() } else { '' }
    if ($a.Words.Count -lt 2 -or -not $name) { Die 'Usage: rename-collection KEY-or-name NEW NAME [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $c = Resolve-Collection $cols $a.Words[0]
    if ([string]$c.data.name -ceq $name) { Say "ALREADY named `"$name`": $($c.key)"; return }
    $pk = if ($c.data.parentCollection) { [string]$c.data.parentCollection } else { $false }
    $clash = Sibling-Clash $cols ([string]$c.key) $pk $name
    if ($clash) { Die "A collection named `"$($clash.data.name)`" already exists there ($($clash.key))." }
    Say "PLAN rename $($c.key) : $($c.data.name) -> $name"
    if (-not $a.Yes) { if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to rename it.' }; return }
    Assert-Write
    Batch-Write $lib 'collections' @([ordered]@{ key = [string]$c.key; version = [long]$c.version; name = $name }) { param($p) "Renamed $($p.key)" }
}

# Moves a collection inside another one, or to the top level (with everything in it).
function Cmd-MoveCollection {
    $a = Parse-Args $Rest
    $top = $a.Flags.ContainsKey('--top')
    if ($a.Words.Count -eq 0 -or $top -eq [bool]$a.Opts['--parent']) { Die 'Usage: move-collection KEY-or-name --parent KEY-or-name | --top [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $names = Collection-Names $cols
    $c = Resolve-Collection $cols ($a.Words -join ' ')
    $target = if ($top) { $false } else { [string](Resolve-Collection $cols $a.Opts['--parent']).key }
    if ($target) {
        $byKey = @{}; foreach ($x in $cols) { $byKey[[string]$x.key] = $x }
        $p = $target; $steps = 0
        while ($p -and $steps -lt 1000) {
            $steps++
            if ($p -ceq [string]$c.key) { Die 'A collection cannot go inside itself or one of its own sub-collections.' }
            $p = if ($byKey.ContainsKey($p) -and $byKey[$p].data.parentCollection) { [string]$byKey[$p].data.parentCollection } else { $null }
        }
    }
    $current = if ($c.data.parentCollection) { [string]$c.data.parentCollection } else { $false }
    $same = if ($target) { $current -is [string] -and $current -ceq $target } else { $current -is [bool] }
    if ($same) { Say "ALREADY there: $($c.key) : $($c.data.name) ($(Collection-Place $names $target))"; return }
    $clash = Sibling-Clash $cols ([string]$c.key) $target ([string]$c.data.name)
    if ($clash) { Die "A collection named `"$($clash.data.name)`" already exists there ($($clash.key))." }
    Say "PLAN move collection $($c.key) : $($c.data.name)  ($(Collection-Place $names $current) -> $(Collection-Place $names $target))"
    if (-not $a.Yes) { if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to move it.' }; return }
    Assert-Write
    Batch-Write $lib 'collections' @([ordered]@{ key = [string]$c.key; version = [long]$c.version; parentCollection = $target }) { param($p) "Moved collection $($p.key)" }
}

# Full details of items, with their abstracts (for sorting and screening).
function Cmd-Details {
    $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0 -and -not $a.Opts['--collection']) { Die 'Usage: details ITEMKEY [ITEMKEY ...] | --collection KEY-or-name' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $names = Collection-Names $cols
    $keys = New-Object Collections.Generic.List[string]
    foreach ($k in $a.Unique) { $keys.Add($k) }
    if ($a.Opts['--collection']) {
        $coll = [string](Resolve-Collection $cols $a.Opts['--collection']).key
        foreach ($it in (Sorted-Items (Sync-Cache $lib))) {
            if ($it.itemType -cne 'note' -and $it.itemType -cne 'attachment' -and (@($it.collections) -ccontains $coll) -and -not $keys.Contains([string]$it.key)) { $keys.Add([string]$it.key) }
        }
    }
    $items = Fetch-Items $lib $keys.ToArray()
    for ($n = 0; $n -lt $keys.Count; $n++) {
        $k = $keys[$n]
        if ($n) { Say '' }
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        $d = $items[$k].data
        $cr = @(@($d.creators) | Where-Object { $null -ne $_ } | ForEach-Object { if ($_.lastName) { [string]$_.lastName } else { [string]$_.name } })
        $who = if ($cr.Count -eq 0) { '(no author)' } elseif ($cr.Count -gt 3) { ($cr[0..2] -join ', ') + ' et al.' } else { $cr -join ', ' }
        $year = if ([string]$d.date -match '\d{4}') { $Matches[0] } else { '' }
        $pub = @($d.publicationTitle, $d.bookTitle, $d.proceedingsTitle, $d.repository, $d.publisher) | Where-Object { $_ } | Select-Object -First 1
        $tags = @(@($d.tags) | Where-Object { $null -ne $_ } | ForEach-Object { [string]$_.tag })
        Say "$k  $who ($year)  $($d.title)"
        Say ("     Type: $($d.itemType)" + $(if ($pub) { "   In: $pub" } else { '' }) + $(if ($d.DOI) { "   DOI: $($d.DOI)" } else { '' }))
        $cl = Collection-Label $names @(@($d.collections) | Where-Object { $_ })
        Say ("     Collections: " + $(if ($cl) { $cl } else { '(none)' }) + "   Tags: " + $(if ($tags.Count) { $tags -join ', ' } else { '(none)' }))
        $abs = ([string]$d.abstractNote -replace '\s+', ' ').Trim()
        Say ("     Abstract: " + $(if ($abs) { $abs } else { '(no abstract in Zotero)' }))
    }
}

# Creates a collection (there is no command to delete one).
function Cmd-NewCollection {
    $a = Parse-Args $Rest
    $name = ($a.Words -join ' ').Trim()
    if (-not $name) { Die 'Usage: new-collection NAME [--parent KEY-or-name] [--yes]' }
    $lib = Get-Library
    $cols = Get-Collections $lib
    $parent = if ($a.Opts['--parent']) { Resolve-Collection $cols $a.Opts['--parent'] } else { $null }
    foreach ($c in $cols) {
        $samePlace = if ($parent) { [string]$c.data.parentCollection -ceq [string]$parent.key } else { -not $c.data.parentCollection }
        if ($samePlace -and ([string]$c.data.name).ToLowerInvariant() -ceq $name.ToLowerInvariant()) {
            Die "A collection named `"$($c.data.name)`" already exists there ($($c.key))."
        }
    }
    $where = if ($parent) { " (inside $($parent.data.name))" } else { ' (top level)' }
    Say "PLAN new collection: $name$where"
    if (-not $a.Yes) { if (Test-ReadOnly) { Say $ReadOnlyNote } else { Say 'Preview only - nothing was written. Repeat the command with --yes to create it.' }; return }
    Assert-Write
    $pk = if ($parent) { [string]$parent.key } else { $false }
    $r = Invoke-Zotero POST "/$lib/collections" -Body @(@{ name = $name; parentCollection = $pk }) -Create
    $made = $null
    if ($r.Data -and $r.Data.successful) { $made = $r.Data.successful.'0' }
    if (-not $made) { Die 'Zotero did not create the collection.' }
    Say "Created $($made.key)  $name"
}

# The entries of a formatted reference list from Zotero (HTML), as plain text with *italics*.
function Bib-Entries($Html) {
    $out = New-Object Collections.Generic.List[string]
    $parts = [regex]::Split([string]$Html, '<div class="csl-entry"[^>]*>')
    for ($j = 1; $j -lt $parts.Count; $j++) {
        $t = $parts[$j] -replace '</?(i|em)>', '*' -replace '</?(b|strong)>', '**' -replace '</div>', ' ' -replace '<[^>]+>', ''
        $t = ([Net.WebUtility]::HtmlDecode($t) -replace '\s+', ' ').Trim()
        if ($t) { $out.Add($t) }
    }
    return ,$out.ToArray()
}
$StyleHelp = 'Use a style ID from https://www.zotero.org/styles (for example apa, chicago-author-date, modern-language-association).'

# Formatted references from Zotero's own citation styles (or BibTeX/RIS).
function Cmd-Cite {
    $lib = Get-Library; $a = Parse-Args $Rest
    $style = if ($a.Opts['--style']) { $a.Opts['--style'] } else { 'apa' }
    $format = if ($a.Opts['--format']) { $a.Opts['--format'] } else { 'text' }
    if (-not (@('text', 'bibtex', 'ris') -ccontains $format)) { Die '--format must be text, bibtex or ris.' }
    $keys = New-Object Collections.Generic.List[string]
    foreach ($w in $a.Words) { $keys.Add($w) }
    if ($a.Opts['--collection']) {
        $coll = [string](Resolve-Collection (Get-Collections $lib) $a.Opts['--collection']).key
        foreach ($it in (Sorted-Items (Sync-Cache $lib))) {
            if ((@($it.collections) -ccontains $coll) -and -not $keys.Contains([string]$it.key)) { $keys.Add([string]$it.key) }
        }
    }
    if ($keys.Count -eq 0) { Die 'Usage: cite ITEMKEY [ITEMKEY ...] | --collection KEY-or-name  [--style apa] [--format text|bibtex|ris]' }
    $lines = New-Object Collections.Generic.List[string]
    $blocks = New-Object Collections.Generic.List[string]
    for ($i = 0; $i -lt $keys.Count; $i += 50) {
        $batch = $keys.GetRange($i, [Math]::Min(50, $keys.Count - $i)).ToArray() -join ','
        $q = "/$lib/items?itemKey=$batch" + $(if ($format -ceq 'text') { '&format=bib&style=' + (Enc $style) } else { "&format=$format" })
        $r = Invoke-Zotero GET $q -Raw -Text
        if ($r.Status -eq 400 -and $format -ceq 'text') { Die "Zotero does not know the citation style `"$style`". Use a style ID from https://www.zotero.org/styles (for example apa, chicago-author-date, modern-language-association)." }
        if ($r.Status -ge 400) { Die ("Zotero error $($r.Status). " + (Explain-Status $r.Status)) }
        if ($format -ceq 'text') {
            foreach ($t in (Bib-Entries $r.Data)) { $lines.Add($t) }
        } elseif (([string]$r.Data).Trim()) { $blocks.Add((([string]$r.Data) -replace "`r`n", "`n").Trim()) }
    }
    if ($format -ceq 'text') {
        $out = if ($keys.Count -gt 50) { Sort-Ordinal $lines.ToArray() } else { $lines.ToArray() }
        foreach ($l in $out) { Say $l }
    } else { Say ($blocks.ToArray() -join "`n`n") }
}

# A DOI as a web address (only the characters that would break a link are encoded).
# A PDF in pdfs/ for this item: KEY.pdf or KEY_anything.pdf.
function Local-Pdf([string]$Name, [string]$Key) { return ($Name -match '\.pdf$' -and ($Name.StartsWith($Key + '_', [StringComparison]::Ordinal) -or $Name -ceq "$Key.pdf")) }
function Doi-Link([string]$Doi) {
    $sb = New-Object Text.StringBuilder
    foreach ($c in $Doi.ToCharArray()) {
        if (('%"#<>?{}|\^`[] ' + "`t").IndexOf($c) -ge 0) { [void]$sb.Append([uri]::EscapeDataString([string]$c)) } else { [void]$sb.Append($c) }
    }
    return 'https://doi.org/' + $sb.ToString()
}
# The items (in a collection, or the whole library) without a PDF in Zotero or in pdfs/, each with its full reference and a
# link to open in the browser (through the library's proxy if zotero.json has "proxy").
function Cmd-MissingPdfs {
    $lib = Get-Library; $a = Parse-Args $Rest
    $style = if ($a.Opts['--style']) { $a.Opts['--style'] } else { 'apa' }
    $coll = if ($a.Opts['--collection']) { Resolve-Collection (Get-Collections $lib) $a.Opts['--collection'] } else { $null }
    $items = @((Sorted-Items (Sync-Cache $lib)) | Where-Object {
        $_.itemType -cne 'note' -and $_.itemType -cne 'attachment' -and (-not $coll -or (@($_.collections) -ccontains [string]$coll.key)) })
    $have = @{}
    foreach ($att in (Get-All $lib '/items?itemType=attachment')) {
        $d = $att.data
        if ($d.parentItem -and $d.contentType -ceq 'application/pdf' -and $d.linkMode -cne 'linked_url') { $have[[string]$d.parentItem] = $true }
    }
    $pdfDir = In-Project 'pdfs'
    $local = if (Test-Path -LiteralPath $pdfDir) { @(Get-ChildItem -LiteralPath $pdfDir -Force | ForEach-Object { $_.Name }) } else { @() }
    $missing = @($items | Where-Object {
        $k = [string]$_.key
        -not $have.ContainsKey($k) -and -not (@($local | Where-Object { Local-Pdf $_ $k }).Count)
    })
    $where = if ($coll) { "in $($coll.data.name)" } else { 'in the library' }
    if ($missing.Count -eq 0) { Say "Every item $where has a PDF ($($items.Count) items)."; return }
    $entries = @()
    for ($i = 0; $i -lt $missing.Count; $i += 50) {
        $keys = @($missing[$i..([Math]::Min($i + 50, $missing.Count) - 1)] | ForEach-Object { [string]$_.key }) -join ','
        $r = Invoke-Zotero GET "/$lib/items?itemKey=$keys&include=bib,data&style=$(Enc $style)" -Raw
        if ($r.Status -eq 400) { Die "Zotero does not know the citation style `"$style`". $StyleHelp" }
        if ($r.Status -ge 400) { Die ("Zotero error $($r.Status). " + (Explain-Status $r.Status)) }
        foreach ($x in @($r.Data | Where-Object { $null -ne $_ })) {
            $cite = @(Bib-Entries $x.bib)
            $c = if ($cite.Count) { $cite[0] } else { Stop-Text ([string]$x.data.title) }
            $entries += [pscustomobject]@{ Key = [string]$x.key; Cite = $c
                Doi = (([string]$x.data.DOI).Trim() -replace '^(https?://(dx\.)?doi\.org/|doi:)', ''); Url = ([string]$x.data.url).Trim() }
        }
    }
    $sortKeys = [string[]]@($entries | ForEach-Object { $_.Cite + [char]0 + $_.Key })
    $arr = [object[]]$entries
    if ($arr.Count -gt 1) { [Array]::Sort([Array]$sortKeys, [Array]$arr, [Collections.IComparer][StringComparer]::Ordinal) }
    $cfg = Read-Config
    $proxy = if ($cfg -and $cfg.proxy) { ([string]$cfg.proxy).Trim() } else { '' }
    Say "$($missing.Count) of $($items.Count) items $where have no PDF:"
    foreach ($e in $arr) {
        Say ''
        Say "$($e.Key)  $($e.Cite)"
        if ($e.Doi) { Say ('          ' + $proxy + (Doi-Link $e.Doi)) }
        elseif ($e.Url) { Say ('          ' + $proxy + $e.Url) }
        else { Say '          (no DOI or web address: search for the title in your library''s catalogue)' }
    }
    Say ''
    Say 'To add a PDF: open the link (on campus, or signed in to your library), download the PDF, and drag it onto the item in Zotero.'
    Say "Or save it in pdfs/ named KEY_Author.pdf (for example $($arr[0].Key)_Author.pdf)."
}

# Checks the [@ITEMKEY] citations in a note: every source must be in the library, and read in full.
function Cmd-Check {
    $file = if ($Rest.Count -gt 0) { $Rest[0] } else { '' }
    if (-not $file) { Die 'Usage: check FILE   (a note in this project that cites sources as [@ITEMKEY] or [@ITEMKEY, p. 12])' }
    $text = Read-TextFile (In-Project $file)
    if ($null -eq $text) { Die "No file $file in this project." }
    $keys = New-Object Collections.Generic.List[string]
    foreach ($m in [regex]::Matches($text, '\[[^\[\]]*\]')) {
        foreach ($k in [regex]::Matches($m.Value, '@([2-9A-Z]{8})(?![A-Za-z0-9])')) {
            $key = $k.Groups[1].Value
            $ok = $true
            foreach ($ch in $key.ToCharArray()) { if ($KeyChars.IndexOf($ch) -lt 0) { $ok = $false } }
            if ($ok -and -not $keys.Contains($key)) { $keys.Add($key) }
        }
    }
    if ($keys.Count -eq 0) { Say "No citations like [@ABCD2345] found in $file."; return }
    $items = Sync-Cache (Get-Library)
    $read = 0; $abs = 0; $pull = 0; $none = 0; $missing = 0
    foreach ($key in $keys) {
        if (-not $items.ContainsKey($key)) { $missing++; Say "NOT IN LIBRARY     $key"; continue }
        $it = $items[$key]
        $label = "$key  " + (Item-Label $it)
        if (Has-Tag $it 'read-full') { $read++; Say "OK (read in full)  $label" }
        elseif (Has-Tag $it 'abstract-only') { $abs++; Say "ABSTRACT ONLY      $label" }
        elseif (Has-Tag $it 'to-pull') { $pull++; Say "NOT READ (to-pull) $label" }
        else { $none++; Say "NO READ STATUS     $label" }
    }
    Say ''
    Say "$($keys.Count) sources cited: $read read in full, $abs abstract only, $pull not read yet, $none without a status, $missing not in the library."
    $rc = Retraction-Check $items @($keys | Where-Object { $items.ContainsKey($_) }) -Soft
    if ($rc.Error) { Say ('Retractions not checked: ' + $rc.Error); return }
    Say "Retractions (OpenAlex): $($rc.Checked.Count) checked, $($rc.NoDoi.Count + $rc.NotFound.Count) not checked (no DOI, or not in OpenAlex), $($rc.Retracted.Count) retracted."
    foreach ($k in $rc.Retracted) { Say (Retracted-Line $items $k) }
}

# Where to find each item's PDF: in pdfs/ or in the local Zotero storage.
function Cmd-Pdf {
    if ($Rest.Count -eq 0) { Die 'Usage: pdf ITEMKEY [ITEMKEY ...]' }
    $lib = Get-Library; $items = Sync-Cache $lib; $cfg = Read-Config
    $dataDir = if ($cfg -and $cfg.zoteroDataDir) { [string]$cfg.zoteroDataDir } else { ($env:USERPROFILE -replace '\\', '/') + '/Zotero' }
    $dataDir = $dataDir -replace '\\', '/'
    $pdfDir = In-Project 'pdfs'
    $local = if (Test-Path -LiteralPath $pdfDir) { Sort-Ordinal @(Get-ChildItem -LiteralPath $pdfDir -Force | ForEach-Object { $_.Name }) } else { @() }
    foreach ($key in $Rest) {
        if (-not $items.ContainsKey($key)) { Say "NOT IN LIBRARY $key"; continue }
        $it = $items[$key]
        $found = $false
        foreach ($f in $local) { if (Local-Pdf $f $key) { $found = $true; Say "IN PROJECT     $key  pdfs/$f" } }
        foreach ($ch in (Get-All $lib "/items/$key/children")) {
            $d = $ch.data
            if ($d.itemType -cne 'attachment' -or $d.contentType -cne 'application/pdf') { continue }
            if ($d.linkMode -ceq 'linked_file') {
                $found = $true
                $p = [string]$d.path -replace '\\', '/'
                if (Test-Path -LiteralPath $p -PathType Leaf) { Say "IN ZOTERO      $key  $p" } else { Say "LINKED, MISSING $key  $p" }
            } elseif ($d.linkMode -ceq 'imported_file' -or $d.linkMode -ceq 'imported_url') {
                $found = $true
                $path = "$dataDir/storage/$($ch.key)/$($d.filename)"
                if (Test-Path -LiteralPath $path -PathType Leaf) { Say "IN ZOTERO      $key  $path" }
                else { Say "NOT SYNCED     $key  $($d.filename) (Zotero has it, but it is not in $dataDir/storage on this computer: open Zotero and let it sync, or try: fulltext $key)" }
            }
        }
        if (-not $found) { Say "NO PDF         $key  $(Item-Label $it)  (try: fetch-oa $key)" }
    }
}

# The user's own highlights, comments and notes on items, from Zotero (annotations made in Zotero's PDF reader, and child notes).
$Colors = @{ '#ffd400' = 'yellow'; '#ff6666' = 'red'; '#5fb236' = 'green'; '#2ea8e5' = 'blue'; '#a28ae5' = 'purple'; '#e56eee' = 'magenta'
    '#f19837' = 'orange'; '#aaaaaa' = 'gray' }
function One-Line($s) { return (([string]$s) -replace '\s+', ' ').Trim() }
function Note-Lines($Html) {
    $s = [string]$Html -replace '(?i)<br\s*/?>', "`n" -replace '(?i)</(p|div|h[1-6]|li|blockquote|pre|tr)>', "`n" -replace '(?i)<li[^>]*>', '- '
    return ,@((Clean-Text $s) -split "`n" | ForEach-Object { One-Line $_ } | Where-Object { $_ })
}
function Cmd-Highlights {
    $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0 -and -not $a.Opts['--collection']) { Die 'Usage: highlights ITEMKEY [ITEMKEY ...] | --collection KEY-or-name' }
    $lib = Get-Library
    $items = Sync-Cache $lib
    $keys = New-Object Collections.Generic.List[string]
    foreach ($k in $a.Unique) { $keys.Add($k) }
    if ($a.Opts['--collection']) {
        $coll = [string](Resolve-Collection (Get-Collections $lib) $a.Opts['--collection']).key
        foreach ($it in (Sorted-Items $items)) {
            if ($it.itemType -cne 'note' -and $it.itemType -cne 'attachment' -and (@($it.collections) -ccontains $coll) -and -not $keys.Contains([string]$it.key)) { $keys.Add([string]$it.key) }
        }
    }
    for ($n = 0; $n -lt $keys.Count; $n++) {
        $k = $keys[$n]
        if ($n) { Say '' }
        if (-not $items.ContainsKey($k)) { Say "NOT FOUND $k : no item with this key in the library"; continue }
        Say "$k  $(Item-Label $items[$k])"
        $found = $false
        $children = Get-All $lib "/items/$k/children"
        foreach ($ch in $children) {
            $d = $ch.data
            if ($d.itemType -cne 'attachment') { continue }
            $anns = @((Get-All $lib "/items/$($ch.key)/children") | Where-Object { $_.data -and $_.data.itemType -ceq 'annotation' })
            if ($anns.Count -eq 0) { continue }
            $found = $true
            if ($anns.Count -gt 1) {
                $sk = [string[]]@($anns | ForEach-Object { [string]$_.data.annotationSortIndex + [char]0 + [string]$_.key })
                $arr = [object[]]$anns
                [Array]::Sort([Array]$sk, [Array]$arr, [Collections.IComparer][StringComparer]::Ordinal)
                $anns = $arr
            }
            $fname = if ($d.filename) { [string]$d.filename } elseif ($d.title) { [string]$d.title } else { [string]$ch.key }
            Say "  From ${fname}:"
            foreach ($an in $anns) {
                $x = $an.data
                $type = [string]$x.annotationType
                $hex = ([string]$x.annotationColor).ToLowerInvariant()
                $color = if ($Colors.ContainsKey($hex)) { $Colors[$hex] } else { $hex }
                $text = One-Line $x.annotationText
                $comment = One-Line $x.annotationComment
                $page = if ($x.annotationPageLabel) { [string]$x.annotationPageLabel } else { '?' }
                $head = "    p. $page, " + $(if ($color) { "$color " } else { '' }) + $type
                if ($type -ceq 'highlight' -or $type -ceq 'underline') {
                    Say ($head + ': "' + $text + '"')
                    if ($comment) { Say "      comment: $comment" }
                } elseif ($type -ceq 'note' -or $type -ceq 'text') {
                    Say ($head + ': ' + $(if ($comment) { $comment } elseif ($text) { $text } else { '(empty)' }))
                } else {
                    Say ($head + ' (a marked area or drawing: open it in Zotero to see it)')
                    if ($comment) { Say "      comment: $comment" }
                }
            }
        }
        foreach ($ch in $children) {
            if (-not $ch.data -or $ch.data.itemType -cne 'note') { continue }
            $lines = Note-Lines $ch.data.note
            if ($lines.Count -eq 0) { continue }
            $found = $true
            Say '  Note:'
            foreach ($l in $lines) { Say "    $l" }
        }
        if (-not $found) { Say '  (no highlights, comments or notes in Zotero)' }
    }
}

# Saves the text Zotero extracted from an item's PDF (Zotero's full-text index, synced between computers) as
# pdfs/KEY_zotero-text.txt: for reading a paper whose PDF is not on this computer.
function Parse-BigJson([string]$Text) {
    # ConvertFrom-Json in Windows PowerShell refuses texts over about 2 MB; a whole book can be longer.
    Add-Type -AssemblyName System.Web.Extensions
    $js = New-Object Web.Script.Serialization.JavaScriptSerializer
    $js.MaxJsonLength = [int]::MaxValue
    return $js.DeserializeObject($Text)
}
function Cmd-Fulltext {
    $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0) { Die 'Usage: fulltext ITEMKEY [ITEMKEY ...]' }
    $lib = Get-Library
    $items = Sync-Cache $lib
    foreach ($k in $a.Unique) {
        if (-not $items.ContainsKey($k)) { Say "NOT IN LIBRARY $k"; continue }
        $it = $items[$k]
        $pdfs = @((Get-All $lib "/items/$k/children") | Where-Object { $_.data -and $_.data.itemType -ceq 'attachment' -and $_.data.contentType -ceq 'application/pdf' })
        if ($pdfs.Count -eq 0) { Say "NO PDF         $k  $(Item-Label $it)  (try: fetch-oa $k)"; continue }
        $saved = $false
        foreach ($p in $pdfs) {
            $r = Invoke-Zotero GET "/$lib/items/$($p.key)/fulltext" -Raw -Text
            if ($r.Status -eq 404) { continue }
            if ($r.Status -ge 400) { Die ("Zotero error $($r.Status). " + (Explain-Status $r.Status)) }
            if (-not $r.Data) { continue }
            $ft = Parse-BigJson $r.Data
            if (-not ($ft -is [Collections.IDictionary])) { continue }
            $text = if ($ft.ContainsKey('content')) { [string]$ft['content'] } else { '' }
            $text = $text -replace "`r`n?", "`n"
            if (-not $text.Trim()) { continue }
            $file = "pdfs/${k}_zotero-text.txt"
            Write-TextFile (In-Project $file) $text
            $total = 0; $done = 0
            if ($ft.ContainsKey('totalPages') -and $ft['totalPages']) { $total = [int]$ft['totalPages'] }
            if ($ft.ContainsKey('indexedPages') -and $ft['indexedPages']) { $done = [int]$ft['indexedPages'] }
            $pages = if (-not $total) { 'number of pages not known' } elseif ($done -ge $total) { "all $total pages" } else { "only $done of $total pages: Zotero indexed part of it" }
            $fname = if ($p.data.filename) { [string]$p.data.filename } else { [string]$p.key }
            Say "SAVED          $file  (Zotero's text of $fname, $pages)"
            $saved = $true
            break
        }
        if (-not $saved) { Say "NO TEXT        $k  $(Item-Label $it)  (Zotero has no text of its PDF: open the PDF once in Zotero on a computer that has it, and let it sync)" }
    }
}

# Downloads legal open-access copies (found by OpenAlex) into pdfs/.
function Cmd-FetchOa {
    if ($Rest.Count -eq 0) { Die 'Usage: fetch-oa ITEMKEY-or-DOI [ITEMKEY-or-DOI ...]' }
    $cfg = Read-Config
    $items = if ($cfg -and $cfg.library -and (Has-Key 'zotero')) { Sync-Cache ([string]$cfg.library) } else { @{} }
    $dois = Doi-Index $items
    $pdfDir = In-Project 'pdfs'
    $local = if (Test-Path -LiteralPath $pdfDir) { @(Get-ChildItem -LiteralPath $pdfDir -Force | ForEach-Object { $_.Name }) } else { @() }
    foreach ($arg in $Rest) {
        $key = $null; $doi = ''
        if ($items.ContainsKey($arg)) {
            $key = $arg
            $doi = Norm-Doi $items[$key].DOI
            if (-not $doi) { Say "NO DOI         $key  $(Item-Label $items[$key])  (find the PDF by hand)"; continue }
        } else {
            $doi = Norm-Doi $arg
            if (-not (Is-Doi $doi)) { Say "NOT FOUND      $arg (not a DOI, and no item with this key in the library)"; continue }
            if ($dois.ContainsKey($doi)) { $key = $dois[$doi] }
        }
        $name = if ($key) { "${key}_" + (Ascii-Name $items[$key].creator) + $items[$key].year } else { $doi -creplace '[^a-z0-9.]+', '_' }
        $file = "pdfs/$name.pdf"
        if ($local -ccontains "$name.pdf") { Say "ALREADY        $file"; continue }
        $w = Invoke-OpenAlex ('/works/doi:' + (Enc $doi) + '?select=id,doi,best_oa_location,locations,primary_location') -Allow404
        if (-not $w) { Say "NOT IN OPENALEX doi:$doi"; continue }
        $urls = New-Object Collections.Generic.List[string]; $landing = ''
        foreach ($l in (@($w.Data.best_oa_location) + @($w.Data.locations))) {
            if (-not $l) { continue }
            if ($l.pdf_url -and -not $urls.Contains([string]$l.pdf_url)) { $urls.Add([string]$l.pdf_url) }
            if ($l.is_oa -and $l.landing_page_url -and -not $landing) { $landing = [string]$l.landing_page_url }
        }
        if ($urls.Count -eq 0) {
            if ($landing) { Say "NO OPEN COPY   doi:$doi  (open-access page: $landing)" } else { Say "NO OPEN COPY   doi:${doi}  (paywalled? tag it to-pull and download it through your library)" }
            continue
        }
        $saved = $false
        foreach ($u in $urls) {
            if ((Save-Download $u $file).IsPdf) { Say ("SAVED          $file  (from " + ($u -replace '^https?://([^/]+).*$', '$1') + ')'); $saved = $true; break }
        }
        if (-not $saved) { Say ("COULD NOT DOWNLOAD doi:$doi  open " + $(if ($landing) { $landing } else { $urls[0] }) + " in your browser and save the PDF as $file") }
    }
}

function Cmd-Search {
    $a = Parse-Args $Rest
    # An argument with spaces is an exact phrase ("politics of hope"): the quotes are added here, because some shells drop them.
    $q = (@($a.Words | ForEach-Object { $w = $_.Trim(); if ($w -match '\s' -and $w -notmatch '^".*"$') { '"' + $w + '"' } else { $w } }) -join ' ').Trim()
    if (-not $q) { Die 'Usage: search WORDS [--from YEAR] [--to YEAR] [--type article|book|book-chapter|preprint|review] [--sort relevance|cited|newest] [--limit N]' }
    $limit = Get-Limit $a 20 100
    $filters = @(); $shown = @()
    foreach ($o in @('--from', '--to')) {
        if (-not $a.Opts.ContainsKey($o)) { continue }
        if ($a.Opts[$o] -notmatch '^[0-9]{4}$') { Die "$o must be a year, like 2015." }
        $filters += $(if ($o -ceq '--from') { "from_publication_date:$($a.Opts[$o])-01-01" } else { "to_publication_date:$($a.Opts[$o])-12-31" })
        $shown += ($o.Substring(2) + ' ' + $a.Opts[$o])
    }
    if ($a.Opts['--type']) { $filters += 'type:' + (Enc $a.Opts['--type']); $shown += ('type ' + $a.Opts['--type']) }
    $sortName = if ($a.Opts['--sort']) { $a.Opts['--sort'] } else { 'relevance' }
    $sorts = @{ relevance = ''; cited = 'cited_by_count:desc'; newest = 'publication_date:desc' }
    if (-not (@('relevance', 'cited', 'newest') -ccontains $sortName)) { Die '--sort must be relevance, cited or newest.' }
    $sort = $sorts[$sortName]
    $path = '/works?search=' + (Enc $q) + "&per_page=$limit&select=$WorkFields" +
        $(if ($filters.Count) { '&filter=' + ($filters -join ',') } else { '' }) + $(if ($sort) { "&sort=$sort" } else { '' })
    $dois = Library-DoisIfAvailable
    $r = Invoke-OpenAlex $path
    $results = @(@($r.Data.results) | Where-Object { $null -ne $_ })
    Say ("$([string]$r.Data.meta.count) works found for `"$q`"; showing $($results.Count)." + (Searches-Left $r.Headers))
    for ($i = 0; $i -lt $results.Count; $i++) { Say (Format-Work $results[$i] ($i + 1) $dois) }
    if ($sort) { $shown += "sort $sortName" }
    Log-Search @('OpenAlex search', $q, ($shown -join '; '), [string]$r.Data.meta.count, $results.Count)
}

function Cmd-CitedBy {
    $a = Parse-Args $Rest
    if ($a.Words.Count -ne 1) { Die 'Usage: cited-by DOI [--limit N]' }
    $limit = Get-Limit $a 25 100
    $w = Work-ByDoi $a.Words[0] 'id,display_name,cited_by_count'
    $dois = Library-DoisIfAvailable
    $r = Invoke-OpenAlex ('/works?filter=cites:' + (Short-Id $w.id) + "&sort=cited_by_count:desc&per_page=$limit&select=$WorkFields")
    $results = @(@($r.Data.results) | Where-Object { $null -ne $_ })
    Say "`"$(Clean-Text $w.display_name)`" is cited by $([string]$r.Data.meta.count) works in OpenAlex; showing the $($results.Count) most cited."
    for ($i = 0; $i -lt $results.Count; $i++) { Say (Format-Work $results[$i] ($i + 1) $dois) }
    Log-Search @('OpenAlex cited-by', ('doi:' + (Norm-Doi $a.Words[0]) + ' "' + (Clean-Text $w.display_name) + '"'), 'most cited first', [string]$r.Data.meta.count, $results.Count)
}

function Cmd-References {
    $a = Parse-Args $Rest
    if ($a.Words.Count -ne 1) { Die 'Usage: references DOI [--limit N]' }
    $limit = Get-Limit $a 100 500
    $w = Work-ByDoi $a.Words[0] 'id,display_name,referenced_works'
    $ids = @(@($w.referenced_works) | Where-Object { $_ } | ForEach-Object { Short-Id $_ })
    $what = 'doi:' + (Norm-Doi $a.Words[0]) + ' "' + (Clean-Text $w.display_name) + '"'
    if ($ids.Count -eq 0) { Say "OpenAlex lists no references for `"$(Clean-Text $w.display_name)`"."; Log-Search @('OpenAlex references', $what, '', 0, 0); return }
    $dois = Library-DoisIfAvailable
    $works = @()
    for ($i = 0; $i -lt $ids.Count; $i += 50) {
        $batch = $ids[$i..([Math]::Min($i + 50, $ids.Count) - 1)] -join '%7C'
        $works += @(@((Invoke-OpenAlex "/works?filter=openalex_id:$batch&per_page=50&select=$WorkFields").Data.results) | Where-Object { $null -ne $_ })
    }
    $keys = [string[]]@($works | ForEach-Object { (1000000000 - [long]$_.cited_by_count).ToString('D10') + ' ' + (Short-Id $_.id) })
    $arr = [object[]]$works
    if ($arr.Count -gt 1) { [Array]::Sort([Array]$keys, [Array]$arr, [Collections.IComparer][StringComparer]::Ordinal) }
    $arr = @($arr | Select-Object -First $limit)
    Say "`"$(Clean-Text $w.display_name)`" has $($ids.Count) references in OpenAlex; showing $($arr.Count), most cited first."
    for ($i = 0; $i -lt $arr.Count; $i++) { Say (Format-Work $arr[$i] ($i + 1) $dois) }
    Log-Search @('OpenAlex references', $what, 'most cited first', $ids.Count, $arr.Count)
}

# Works cited by several of the given papers that are not in the library: what the user's reading points to but
# they do not have yet. One OpenAlex request per 50 papers, and one per 50 works shown.
function Cmd-Gaps {
    $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0 -and -not $a.Opts['--collection']) { Die 'Usage: gaps --collection KEY-or-name | ITEMKEY [ITEMKEY ...] [--min N] [--limit N]' }
    $limit = Get-Limit $a 20 100
    $min = 2
    if ($a.Opts.ContainsKey('--min')) {
        $min = 0
        if ($a.Opts['--min'] -match '^[0-9]+$') { [void][int]::TryParse($a.Opts['--min'], [ref]$min) }
        if ($min -lt 1 -or $min -gt 1000) { Die '--min must be a number from 1 to 1000.' }
    }
    $lib = Get-Library
    $items = Sync-Cache $lib
    $keys = Item-KeysFor $lib $items $a
    $what = $(if ($script:CollectionName) { "collection `"$($script:CollectionName)`", " } else { '' }) + "$($keys.Count) items"
    $byDoi = @{}
    $dois = New-Object Collections.Generic.List[string]
    $noDoi = New-Object Collections.Generic.List[string]
    foreach ($k in $keys) {
        $d = Norm-Doi $items[$k].DOI
        if (-not $d) { $noDoi.Add($k) } elseif (-not $byDoi.ContainsKey($d)) { $byDoi[$d] = $k; $dois.Add($d) }
    }
    $lk = Works-ForDois $dois 'id,doi,referenced_works'
    $seeds = $lk.Found; $last = $lk.Last
    $found = @($dois | Where-Object { $seeds.ContainsKey($_) })
    $notFound = @($dois | Where-Object { -not $seeds.ContainsKey($_) } | ForEach-Object { $byDoi[$_] })
    $left = if ($last) { Searches-Left $last.Headers } else { '' }
    Say ("$($keys.Count) " + $(if ($keys.Count -eq 1) { 'item' } else { 'items' }) + ": $($found.Count) found in OpenAlex, $($noDoi.Count) without a DOI, $($notFound.Count) not in OpenAlex." + $left)
    if ($noDoi.Count) { Say ('Without a DOI (add one in Zotero to include them): ' + ($noDoi -join ', ')) }
    if ($notFound.Count) { Say ('Not in OpenAlex: ' + ($notFound -join ', ')) }
    $filterText = "cited by at least $min; not in the library"
    if ($found.Count -eq 0) { Log-Search @('OpenAlex gaps', $what, $filterText, 0, 0); return }
    $seedIds = @{}; $counts = @{}; $citers = @{}
    $ids = New-Object Collections.Generic.List[string]
    foreach ($d in $found) { $seedIds[(Short-Id $seeds[$d].id)] = $true }
    foreach ($d in $found) {
        $seen = @{}
        foreach ($rw in @(@($seeds[$d].referenced_works) | Where-Object { $_ })) {
            $id = Short-Id $rw
            if (-not $id -or $seen.ContainsKey($id) -or $seedIds.ContainsKey($id)) { continue }
            $seen[$id] = $true
            if (-not $counts.ContainsKey($id)) { $counts[$id] = 0; $citers[$id] = New-Object Collections.Generic.List[string]; $ids.Add($id) }
            $counts[$id] = $counts[$id] + 1
            $citers[$id].Add($byDoi[$d])
        }
    }
    $cand = @($ids | Where-Object { $counts[$_] -ge $min })
    if ($cand.Count -gt 1) {
        $sk = [string[]]@($cand | ForEach-Object { (1000000 - $counts[$_]).ToString('D7') + ' ' + $_ })
        $ca = [string[]]$cand
        [Array]::Sort([Array]$sk, [Array]$ca, [Collections.IComparer][StringComparer]::Ordinal)
        $cand = @($ca)
    }
    $capped = $cand.Count -gt 200
    $cand = @($cand | Select-Object -First 200)
    $works = @()
    for ($i = 0; $i -lt $cand.Count; $i += 50) {
        $batch = $cand[$i..([Math]::Min($i + 50, $cand.Count) - 1)] -join '%7C'
        $works += @(@((Invoke-OpenAlex "/works?filter=openalex_id:$batch&per_page=50&select=$WorkFields").Data.results) | Where-Object { $null -ne $_ })
    }
    $dIdx = Doi-Index $items; $tIdx = Title-Index $items; $inLib = 0
    $keep = @()
    foreach ($w in $works) {
        $d = Work-Doi $w; $t = Norm-Title (Clean-Text $w.display_name)
        if (($d -and $dIdx.ContainsKey($d)) -or ($t -and $tIdx.ContainsKey($t))) { $inLib++; continue }
        if ($counts.ContainsKey((Short-Id $w.id))) { $keep += $w }
    }
    $works = @($keep)
    if ($works.Count -gt 1) {
        $sk = [string[]]@($works | ForEach-Object { $id = Short-Id $_.id
            (1000000 - $counts[$id]).ToString('D7') + ' ' + (1000000000 - [long]$_.cited_by_count).ToString('D10') + ' ' + $id })
        $wa = [object[]]$works
        [Array]::Sort([Array]$sk, [Array]$wa, [Collections.IComparer][StringComparer]::Ordinal)
        $works = @($wa)
    }
    $plus = if ($capped) { '+' } else { '' }
    $capNote = if ($capped) { ' (Only the 200 cited most often were checked; raise --min to narrow.)' } else { '' }
    Say "Together they cite $($ids.Count) other works. Cited by at least $min of them: $($cand.Count)$plus, of which $inLib are already in your library.$capNote"
    Log-Search @('OpenAlex gaps', $what, $filterText, $works.Count, [Math]::Min($limit, $works.Count))
    if ($works.Count -eq 0) { Say "Nothing cited by at least $min of these papers is missing from your library."; return }
    $shown = @($works | Select-Object -First $limit)
    Say "Not in your library (showing $($shown.Count) of $($works.Count), most cited by these papers first):"
    for ($j = 0; $j -lt $shown.Count; $j++) {
        $by = $citers[(Short-Id $shown[$j].id)]
        $list = @($by | Select-Object -First 5) -join ', '
        $more = if ($by.Count -gt 5) { " +$($by.Count - 5) more" } else { '' }
        Say ((Format-Work $shown[$j] ($j + 1) @{}) + "  [cited by $($by.Count): $list$more]")
    }
}

# Which of these papers OpenAlex marks as retracted (its data comes from Retraction Watch and the publishers).
function Cmd-Retractions {
    $a = Parse-Args $Rest
    if ($a.Words.Count -eq 0 -and -not $a.Opts['--collection']) { Die 'Usage: retractions --collection KEY-or-name | ITEMKEY [ITEMKEY ...]' }
    $lib = Get-Library
    $items = Sync-Cache $lib
    $keys = Item-KeysFor $lib $items $a
    $rc = Retraction-Check $items $keys
    $left = if ($rc.Last) { Searches-Left $rc.Last.Headers } else { '' }
    Say ("$($keys.Count) " + $(if ($keys.Count -eq 1) { 'item' } else { 'items' }) + ": $($rc.Checked.Count) checked in OpenAlex, $($rc.NoDoi.Count) without a DOI, $($rc.NotFound.Count) not in OpenAlex." + $left)
    if ($rc.NoDoi.Count) { Say ('Without a DOI (not checked): ' + ($rc.NoDoi -join ', ')) }
    if ($rc.NotFound.Count) { Say ('Not in OpenAlex (not checked): ' + ($rc.NotFound -join ', ')) }
    foreach ($k in $rc.Retracted) { Say (Retracted-Line $items $k) }
    if ($rc.Checked.Count -eq 0) { return }
    $n = $rc.Retracted.Count
    if ($n) { Say ("$n of the $($rc.Checked.Count) checked " + $(if ($n -eq 1) { 'is' } else { 'are' }) + ' marked retracted. Open the link to read the retraction notice before relying on ' + $(if ($n -eq 1) { 'it.' } else { 'them.' })) }
    else { Say "None of the $($rc.Checked.Count) checked is marked retracted." }
}

# ---------------------------------------------------------------- setup (interactive; double-click setup-windows.bat)
function Read-Hidden([string]$Prompt) {
    $sec = Read-Host $Prompt -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function Cmd-Setup {
    Write-Host ''
    Write-Host '=== Zotero setup (one time) ===' -ForegroundColor Cyan
    Write-Host 'Your key is hidden as you type. It is saved encrypted on this computer only.'
    Write-Host ''
    Write-Host 'Your Zotero API keys are here (create or edit a key; see README.md, step 3):'
    Write-Host '    https://www.zotero.org/settings/keys' -ForegroundColor Yellow
    Write-Host ''
    $key = $null
    if ($env:ZOTERO_API_KEY) { $key = $env:ZOTERO_API_KEY.Trim() }
    elseif (Test-Path $KeyFile) {
        $ans = Read-Host 'A saved Zotero key was found. Use it again? (Y/n)'
        if ($ans -notmatch '^[nN]') { $key = Get-Key 'zotero' }
    }
    if (-not $key) {
        Write-Host 'No key yet? Create one on the page shown above.'
        $key = Read-Hidden 'Paste your Zotero API key here'
        if (-not $key) { Die 'Nothing was entered.' }
    }
    $script:KeyCache['zotero'] = $key
    $env:ZOTERO_API_KEY = $key   # for the checks below only (this window); saved encrypted further down

    $r = Invoke-Zotero GET '/keys/current' -Raw
    if ($r.Status -eq 403 -or $r.Status -eq 404) { Die 'Zotero did not accept this key. Check that it was copied completely, or make a new one at https://www.zotero.org/settings/keys, then run setup again.' }
    if ($r.Status -ge 400) { Die ("Zotero error $($r.Status). " + (Explain-Status $r.Status)) }
    $info = $r.Data
    if (-not $info -or -not $info.userID) { Die 'That does not look like a valid Zotero key.' }
    $uid = $info.userID

    $libs = @()
    if ($info.access.user.library) {
        $libs += [pscustomobject]@{ Path = "users/$uid"; Name = 'My personal library'; Write = [bool]$info.access.user.write }
    }
    $allWrite = $false; $perGroup = @{}
    if ($info.access.groups) {
        foreach ($pp in $info.access.groups.PSObject.Properties) {
            if ($pp.Name -eq 'all') { $allWrite = [bool]$pp.Value.write }
            else { $perGroup[$pp.Name] = [bool]$pp.Value.write }
        }
    }
    $groups = (Invoke-Zotero GET "/users/$uid/groups").Data
    $hiddenGroups = 0
    foreach ($g in @($groups | Where-Object { $null -ne $_ })) {
        $gid = [string]$g.id
        $probe = Invoke-Zotero GET "/groups/$gid/items/top?limit=1" -Raw
        if ($probe.Status -gt 0 -and $probe.Status -lt 400) {
            $w = if ($perGroup.ContainsKey($gid)) { $perGroup[$gid] } else { $allWrite }
            $libs += [pscustomobject]@{ Path = "groups/$gid"; Name = "Group: $($g.data.name)"; Write = $w }
        } else { $hiddenGroups++ }
    }
    if ($libs.Count -eq 0) { Die 'This key cannot see any library. Edit the key at https://www.zotero.org/settings/keys and allow library access.' }

    Write-Host ''
    Write-Host 'Libraries this key can reach:'
    for ($n = 0; $n -lt $libs.Count; $n++) {
        $mode = if ($libs[$n].Write) { 'read + write' } else { 'read only' }
        Write-Host ("  {0}. {1}  ({2})" -f ($n + 1), $libs[$n].Name, $mode)
    }
    if ($hiddenGroups -gt 0) {
        Write-Host ''
        Write-Host "  Note: $hiddenGroups of your groups are NOT reachable with this key. To use them, edit the key at" -ForegroundColor Yellow
        Write-Host '  https://www.zotero.org/settings/keys and set that group to Read only or Read/Write, then run setup again.' -ForegroundColor Yellow
    }
    Write-Host ''
    $pick = Read-Host 'Which library is this project for? (type the number)'
    $idx = 0
    if (-not [int]::TryParse($pick, [ref]$idx) -or $idx -lt 1 -or $idx -gt $libs.Count) { Die 'Please run setup again and type one of the numbers shown.' }
    $chosen = $libs[$idx - 1]

    # Optional: an OpenAlex key (more searches per day).
    Write-Host ''
    Write-Host 'Optional: an OpenAlex key lets Claude search for papers more often each day (free; without one, everyone'
    Write-Host 'on your network shares a small daily allowance). Get one here (you can also add it later by running setup again):'
    Write-Host '    https://openalex.org/settings/api' -ForegroundColor Yellow
    $oaKey = $null; $keepOa = $false
    if (Test-Path $OaKeyFile) {
        $ans = Read-Host 'An OpenAlex key is saved. Keep it? (Y/n)'
        if ($ans -notmatch '^[nN]') { $keepOa = $true }
    }
    if (-not $keepOa) { $oaKey = Read-Hidden 'Paste your OpenAlex key here, or just press Enter to skip' }

    # Save the key (encrypted for this Windows user) unless it came from an environment variable.
    if (-not $script:KeyFromEnv) { Save-Key $KeyFile $key }
    if ($oaKey) { Save-Key $OaKeyFile $oaKey }
    $old = Read-Config
    $cfg = [ordered]@{ library = $chosen.Path; name = $chosen.Name; write = [bool]$chosen.Write }
    foreach ($k in @('zoteroDataDir', 'proxy')) { if ($old -and $old.$k) { $cfg[$k] = [string]$old.$k } }   # the user's own settings stay
    Write-TextFile $ProjCfg ((ConvertTo-Json -InputObject $cfg) + "`n")

    $r = Invoke-Zotero GET "/$($chosen.Path)/items/top?limit=1"
    Write-Host ''
    Write-Host "Done. Connected to: $($chosen.Name) - $($r.Headers['total-results']) items." -ForegroundColor Green
    if (-not $chosen.Write) {
        Write-Host 'This key is read-only, so Claude can look things up but not add items. That is the safe default.'
    }
    if ($oaKey) { Write-Host 'OpenAlex key saved.' }
    Write-Host 'You can now close this window and talk to Claude in VS Code.'
}

function Cmd-Help {
@'
Commands (run as  .\zotero.cmd <command>). --collection takes a collection's key or its name.
  setup                       one time: enter your key (hidden) and choose the library
                              (double-click setup-windows.bat instead of typing this)
  test                        check the connection (read only)
Your library (read only):
  collections                 list collections with their keys
  list [--collection C] [--tag NAME]
                              list items
  has DOI-or-title [...]      say which papers are already in the library
  details ITEMKEY [...] | --collection C
                              full details of items, with their abstracts
  highlights ITEMKEY [...] | --collection C
                              your highlights, comments and notes on items, from Zotero
  pdf ITEMKEY [...]           where each item's PDF is: in pdfs/ or in Zotero's storage
  fulltext ITEMKEY [...]      save Zotero's text of an item's PDF in pdfs/ (when the PDF is not here)
  missing-pdfs [--collection C] [--style apa]
                              items without a PDF: full reference and a link to download it
  cite ITEMKEY [...] | --collection C  [--style apa] [--format text|bibtex|ris]
                              formatted references, made by Zotero
  check FILE                  check the [@ITEMKEY] citations in a note: in the library? read in full?
                              retracted? (OpenAlex)
  retractions --collection C | ITEMKEY [...]
                              which of these papers are marked retracted (OpenAlex)
Finding papers (OpenAlex; read only; each search is added to notes/searches.md):
  search WORDS [--from YEAR] [--to YEAR] [--type T] [--sort relevance|cited|newest] [--limit N]
  cited-by DOI [--limit N]    newer works that cite this one (most cited first)
  references DOI [--limit N]  the works this one cites
  gaps --collection C | ITEMKEY [...] [--min 2] [--limit N]
                              works cited by several of these papers that are not in your library
  fetch-oa ITEMKEY-or-DOI [...]
                              save legal open-access PDFs into pdfs/
Changing your library (preview first; writes only with --yes):
  add-doi DOI [DOI ...] [--collection C] [--yes]
                              look each DOI up on Crossref, preview, and add with --yes
                              (journal articles, book chapters, conference papers,
                              preprints, books)
  file ITEMKEY [ITEMKEY ...] --collection C [--yes]
                              put items already in the library into a collection
                              (keeps their other collections; makes no copies)
  unfile ITEMKEY [ITEMKEY ...] --collection C [--yes]
                              take items out of a collection (they stay in the library)
  move ITEMKEY [ITEMKEY ...] --from C --to C [--yes]
                              move items from one collection to another
  tag ITEMKEY tag [tag ...] [--yes]
                              add tags (adds only; never removes)
  status read-full|abstract-only|to-pull ITEMKEY [...] [--yes]
                              set the reading status (replaces the other two status tags)
  new-collection NAME [--parent C] [--yes]
                              create a collection
  rename-collection C NEW NAME [--yes]
  move-collection C --parent C | --top [--yes]
                              rename a collection, or move it inside another or to the top
There is no delete command.
'@ -split "`r?`n" | Where-Object { $_ -ne '' } | ForEach-Object { Say $_ }
}

$script:KeyFromEnv = [bool]$env:ZOTERO_API_KEY
switch ($Command) {
    'setup'          { Cmd-Setup }
    'test'           { Cmd-Test }
    'collections'    { Cmd-Collections }
    'list'           { Cmd-List }
    'has'            { Cmd-Has }
    'add-doi'        { Cmd-AddDoi }
    'file'           { Cmd-File }
    'unfile'         { Cmd-Unfile }
    'move'           { Cmd-Move }
    'rename-collection' { Cmd-RenameCollection }
    'move-collection'   { Cmd-MoveCollection }
    'details'        { Cmd-Details }
    'tag'            { Cmd-Tag }
    'status'         { Cmd-Status }
    'new-collection' { Cmd-NewCollection }
    'cite'           { Cmd-Cite }
    'missing-pdfs'   { Cmd-MissingPdfs }
    'check'          { Cmd-Check }
    'pdf'            { Cmd-Pdf }
    'fetch-oa'       { Cmd-FetchOa }
    'search'         { Cmd-Search }
    'cited-by'       { Cmd-CitedBy }
    'references'     { Cmd-References }
    'gaps'           { Cmd-Gaps }
    'retractions'    { Cmd-Retractions }
    'highlights'     { Cmd-Highlights }
    'fulltext'       { Cmd-Fulltext }
    default          { Cmd-Help }
}
