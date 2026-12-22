# zotero.ps1 - a small, safe Zotero helper for use with Claude Code on Windows.
#
# Safety design
#   * You type your API key ONCE, hidden, by double-clicking setup-windows.bat.
#     It is stored encrypted with Windows' own protection (DPAPI): only your
#     Windows user account on this computer can decrypt it.
#   * Claude only runs commands like  .\zotero.cmd collections .  It never sees
#     the key and this script never prints it.
#   * Reading is always allowed. Anything that writes (add-doi, tag) shows a
#     preview and writes only when you add --yes. There is NO delete command.
#
# Needs only Windows PowerShell 5.1 (already on Windows 10 and 11).
# Run  .\zotero.cmd help  for the command list.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$Api      = 'https://api.zotero.org'
$Root     = Split-Path -Parent $PSScriptRoot
$ProjCfg  = Join-Path $Root 'zotero.json'
$KeyDir   = Join-Path $env:USERPROFILE '.zotero-claude'
$KeyFile  = Join-Path $KeyDir 'key.dat'

$Command = if ($args.Count -gt 0) { [string]$args[0] } else { 'help' }
$Rest    = @(if ($args.Count -gt 1) { $args[1..($args.Count - 1)] | ForEach-Object { [string]$_ } })

# ---------------------------------------------------------------- helpers
function Die([string]$Msg) { [Console]::Error.WriteLine($Msg); exit 1 }

function Get-Opt([string]$Name) {
    $i = [array]::IndexOf($Rest, $Name)
    if ($i -ge 0 -and $i + 1 -lt $Rest.Count) { return $Rest[$i + 1] }
    return $null
}
function Has-Flag([string]$Name) { return ($Rest -contains $Name) }

function Get-Key {
    if ($env:ZOTERO_API_KEY) { return $env:ZOTERO_API_KEY.Trim() }
    if (Test-Path $KeyFile) {
        try {
            $sec = (Get-Content $KeyFile -Raw).Trim() | ConvertTo-SecureString
            $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
            try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
        } catch { Die 'The saved key could not be read (it only works for the Windows account that saved it). Double-click setup-windows.bat again.' }
    }
    Die 'No Zotero key found. Double-click setup-windows.bat to enter it (one time).'
}

function Get-Library {
    if ($env:ZOTERO_LIBRARY) { return $env:ZOTERO_LIBRARY.Trim() }
    if (Test-Path $ProjCfg) {
        $lib = (Get-Content $ProjCfg -Raw -Encoding UTF8 | ConvertFrom-Json).library
        if ($lib) { return $lib }
    }
    Die 'No library chosen for this project. Double-click setup-windows.bat.'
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

# Calls the Zotero API. Returns Status, Headers and Data (parsed JSON).
function Invoke-Zotero {
    param([string]$Method, [string]$Path, $Body = $null, [string]$Key = $null, [hashtable]$Extra = @{})
    if (-not $Key) { $Key = Get-Key }
    $h = @{ 'Zotero-API-Key' = $Key; 'Zotero-API-Version' = '3' }
    foreach ($k in $Extra.Keys) { $h[$k] = $Extra[$k] }
    $p = @{ Uri = $Api + $Path; Method = $Method; Headers = $h; UseBasicParsing = $true }
    if ($null -ne $Body) {
        if ($Method -eq 'POST') { $h['Zotero-Write-Token'] = [guid]::NewGuid().ToString('N') }
        $json = ConvertTo-Json -InputObject $Body -Depth 10 -Compress
        $p.Body = [Text.Encoding]::UTF8.GetBytes($json)
        $p.ContentType = 'application/json; charset=utf-8'
    }
    try { $r = Invoke-WebRequest @p }
    catch {
        $code = 0
        if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
        if ($code -gt 0) { Die ("Zotero error $code. " + (Explain-Status $code)) }
        Die 'Could not reach api.zotero.org. Check your internet connection (or whether it is blocked here).'
    }
    $text = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    $data = $null
    if ($text) { $data = $text | ConvertFrom-Json }
    [pscustomobject]@{ Status = [int]$r.StatusCode; Headers = $r.Headers; Data = $data }
}

# Fetches every page (100 at a time) of a list endpoint.
function Get-All([string]$Lib, [string]$Path) {
    $all = @(); $start = 0
    while ($true) {
        $sep = if ($Path.Contains('?')) { '&' } else { '?' }
        $r = Invoke-Zotero GET "/$Lib$Path${sep}limit=100&start=$start"
        if ($r.Data) { $all += @($r.Data) }
        $start += 100
        $total = 0; [int]::TryParse([string]$r.Headers['Total-Results'], [ref]$total) | Out-Null
        if ($start -ge $total) { break }
    }
    return $all
}

function Norm-Doi([string]$d) {
    return ($d.Trim() -replace '^(https?://(dx\.)?doi\.org/|doi:)', '').ToLower()
}

function Get-LibraryDois([string]$Lib) {
    $map = @{}
    foreach ($i in (Get-All $Lib '/items/top')) {
        if ($i.data.DOI) { $map[(Norm-Doi $i.data.DOI)] = $i.key }
    }
    return $map
}

# ---------------------------------------------------------------- commands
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
        if ($ans -notmatch '^[nN]') { $key = Get-Key }
    }
    if (-not $key) {
        Write-Host 'No key yet? Create one on the page shown above.'
        $sec = Read-Host 'Paste your Zotero API key here' -AsSecureString
        $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
        try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
        if (-not $key) { Die 'Nothing was entered.' }
    }

    $info = (Invoke-Zotero GET '/keys/current' -Key $key).Data
    if (-not $info.userID) { Die 'That does not look like a valid Zotero key.' }
    $uid = $info.userID

    $libs = @()
    if ($info.access.user.library) {
        $w = [bool]$info.access.user.write
        $libs += [pscustomobject]@{ Path = "users/$uid"; Name = 'My personal library'; Write = $w }
    }
    $allWrite = $false; $perGroup = @{}
    if ($info.access.groups) {
        foreach ($pp in $info.access.groups.PSObject.Properties) {
            if ($pp.Name -eq 'all') { $allWrite = [bool]$pp.Value.write }
            else { $perGroup[$pp.Name] = [bool]$pp.Value.write }
        }
    }
    $groups = (Invoke-Zotero GET "/users/$uid/groups" -Key $key).Data
    $hiddenGroups = 0
    foreach ($g in @($groups)) {
        $gid = [string]$g.id
        $canRead = $false
        try {
            $null = Invoke-WebRequest -UseBasicParsing -Uri "$Api/groups/$gid/items/top?limit=1" `
                -Headers @{ 'Zotero-API-Key' = $key; 'Zotero-API-Version' = '3' }
            $canRead = $true
        } catch { $canRead = $false }
        if ($canRead) {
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

    # Save the key (encrypted for this Windows user) unless it came from an environment variable.
    if (-not $env:ZOTERO_API_KEY) {
        New-Item -ItemType Directory -Force -Path $KeyDir | Out-Null
        ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $KeyFile
    }
    @{ library = $chosen.Path; name = $chosen.Name } | ConvertTo-Json | Set-Content -Path $ProjCfg -Encoding UTF8

    $env:ZOTERO_API_KEY = $null
    $r = Invoke-Zotero GET "/$($chosen.Path)/items/top?limit=1" -Key $key
    Write-Host ''
    Write-Host "Done. Connected to: $($chosen.Name) - $($r.Headers['Total-Results']) items." -ForegroundColor Green
    if (-not $chosen.Write) {
        Write-Host 'This key is read-only, so Claude can look things up but not add items. That is the safe default.'
    }
    Write-Host 'You can now close this window and talk to Claude in VS Code.'
}

function Cmd-Test {
    $lib = Get-Library
    $r = Invoke-Zotero GET "/$lib/items/top?limit=1"
    Write-Host "OK (HTTP $($r.Status)). Library $lib has $($r.Headers['Total-Results']) top-level items."
}

function Cmd-Collections {
    $lib = Get-Library
    foreach ($c in (Get-All $lib '/collections')) {
        $sub = if ($c.data.parentCollection) { "  (inside $($c.data.parentCollection))" } else { '' }
        Write-Host ("{0}  {1}  [{2} items]{3}" -f $c.key, $c.data.name, $c.meta.numItems, $sub)
    }
}

function Cmd-List {
    $lib = Get-Library
    $coll = Get-Opt '--collection'; $tag = Get-Opt '--tag'
    $path = if ($coll) { "/collections/$coll/items/top" } else { '/items/top' }
    if ($tag) { $path += '?tag=' + [uri]::EscapeDataString($tag) }
    foreach ($i in (Get-All $lib $path)) {
        $d = $i.data
        $who = ''
        if ($d.creators -and $d.creators.Count -gt 0) {
            $c = $d.creators[0]; $who = if ($c.lastName) { $c.lastName } else { $c.name }
        }
        $yr = if ($d.date -match '\d{4}') { $Matches[0] } else { '' }
        $t = [string]$d.title; if ($t.Length -gt 90) { $t = $t.Substring(0, 90) }
        $tags = if ($d.tags) { ' [' + (($d.tags | ForEach-Object { $_.tag }) -join ', ') + ']' } else { '' }
        Write-Host ("{0}  {1} ({2})  {3}  {4}{5}" -f $i.key, $who, $yr, $t, $d.DOI, $tags)
    }
}

function Cmd-Has {
    if ($Rest.Count -eq 0) { Die 'Usage: has DOI [DOI ...]' }
    $have = Get-LibraryDois (Get-Library)
    foreach ($d in $Rest) {
        $n = Norm-Doi $d
        if ($have.ContainsKey($n)) { Write-Host "IN LIBRARY $($have[$n])  $d" } else { Write-Host "MISSING      $d" }
    }
}

function Get-CrossrefItem([string]$Doi) {
    try {
        # Encode each part of the DOI but keep the slashes (DOIs can contain # ? ; < > that break a URL).
        $path = ($Doi -split '/' | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/'
        $r = Invoke-WebRequest -UseBasicParsing -Uri ('https://api.crossref.org/works/' + $path)
    } catch { Die "Crossref has no record for DOI $Doi. Not adding it." }
    $m = ([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json).message
    $clean = { param($s) [System.Net.WebUtility]::HtmlDecode(([string]$s -replace '<[^>]+>', '')).Replace([string][char]0x2010, '-') }
    if (-not $m.title) { Die "Crossref's record for DOI $Doi has no title. Not adding it; add it by hand in Zotero." }
    $creators = @()
    foreach ($role in @('author', 'editor')) {
        foreach ($a in @($m.$role)) {
            if ($a.family) { $creators += @{ creatorType = $role; firstName = [string]$a.given; lastName = [string]$a.family } }
            elseif ($a.name) { $creators += @{ creatorType = $role; name = [string]$a.name } }
        }
    }
    $item = [ordered]@{
        title    = (& $clean @($m.title)[0])
        creators = $creators
        date     = [string]$m.issued.'date-parts'[0][0]
        DOI      = [string]$m.DOI
        url      = 'https://doi.org/' + $m.DOI
        pages    = ([string]$m.page).Replace('-', [string][char]0x2013)
    }
    $cont = if ($m.'container-title') { & $clean $m.'container-title'[0] } else { '' }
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

function Cmd-AddDoi {
    $lib = Get-Library
    $coll = Get-Opt '--collection'; $yes = Has-Flag '--yes'
    $dois = @()
    for ($i = 0; $i -lt $Rest.Count; $i++) {
        if ($Rest[$i] -eq '--collection') { $i++; continue }
        if ($Rest[$i].StartsWith('--')) { continue }
        $dois += $Rest[$i]
    }
    if ($dois.Count -eq 0) { Die 'Usage: add-doi DOI [DOI ...] [--collection KEY] [--yes]' }
    $have = Get-LibraryDois $lib
    $plan = @()
    foreach ($d in $dois) {
        $n = Norm-Doi $d
        if ($have.ContainsKey($n)) {
            $hint = if ($coll) { "  (to put it in the collection: file $($have[$n]) --collection $coll)" } else { '' }
            Write-Host "SKIP (already in library, $($have[$n])): $d$hint"; continue
        }
        $it = Get-CrossrefItem $n
        if ($coll) { $it.collections = @($coll) }
        $plan += $it
        $au = (($it.creators | Select-Object -First 6 | ForEach-Object { if ($_.lastName) { $_.lastName } else { $_.name } }) -join ', ')
        $src = @($it.publicationTitle, $it.bookTitle, $it.proceedingsTitle, $it.repository, $it.publisher) | Where-Object { $_ } | Select-Object -First 1
        $vol = if ($it.volume) { " $($it.volume)" + $(if ($it.issue) { "($($it.issue))" } else { '' }) } else { '' }
        $pg = if ($it.pages) { ", $($it.pages)" } else { '' }
        Write-Host "PLAN [$($it.itemType)]: $au ($($it.date)). $($it.title). $src$vol$pg. doi:$($it.DOI)"
    }
    if ($plan.Count -eq 0) { return }
    if (-not $yes) { Write-Host ''; Write-Host 'Preview only - nothing was written. Check the records above, then repeat the command with --yes.'; return }
    $r = Invoke-Zotero POST "/$lib/items" -Body $plan
    $ok = @($r.Data.successful.PSObject.Properties).Count; $bad = @($r.Data.failed.PSObject.Properties).Count
    Write-Host "Written: $ok; failed: $bad"
    foreach ($f in $r.Data.failed.PSObject.Properties) { Write-Host "  failed: $($f.Value.message)" }
}

# Adds tags (never removes any). Use for read status: read-full, abstract-only, to-pull.
function Cmd-Tag {
    $lib = Get-Library; $yes = Has-Flag '--yes'
    $args2 = @($Rest | Where-Object { -not $_.StartsWith('--') })
    if ($args2.Count -lt 2) { Die 'Usage: tag ITEMKEY tag [tag ...] [--yes]' }
    $key = $args2[0]; $new = $args2[1..($args2.Count - 1)]
    $r = Invoke-Zotero GET "/$lib/items/$key"
    $existing = @($r.Data.data.tags)
    $names = @($existing | ForEach-Object { $_.tag })
    $add = @($new | Where-Object { $names -notcontains $_ })
    Write-Host "Item $key : $($r.Data.data.title)"
    Write-Host ("  current tags: " + ($(if ($names.Count) { $names -join ', ' } else { '(none)' })))
    Write-Host ("  would add:    " + ($(if ($add.Count) { $add -join ', ' } else { '(nothing new)' })))
    if ($add.Count -eq 0) { return }
    if (-not $yes) { Write-Host 'Preview only - repeat with --yes to apply.'; return }
    # Keep each existing tag exactly as it is (including its type: automatic tags must stay automatic).
    $tags = @($existing | ForEach-Object { $t = @{ tag = $_.tag }; if ($null -ne $_.type) { $t.type = [int]$_.type }; $t }) + @($add | ForEach-Object { @{ tag = $_ } })
    $null = Invoke-Zotero PATCH "/$lib/items/$key" -Body @{ tags = $tags } -Extra @{ 'If-Unmodified-Since-Version' = [string]$r.Data.version }
    Write-Host 'Tags added.'
}

# Puts existing items into a collection (never removes them from other collections; makes no copies).
function Cmd-File {
    $coll = Get-Opt '--collection'; $yes = Has-Flag '--yes'
    $keys = @()
    for ($i = 0; $i -lt $Rest.Count; $i++) {
        if ($Rest[$i] -eq '--collection') { $i++; continue }
        if ($Rest[$i].StartsWith('--')) { continue }
        $keys += $Rest[$i]
    }
    if (-not $coll -or $keys.Count -eq 0) { Die 'Usage: file ITEMKEY [ITEMKEY ...] --collection KEY [--yes]' }
    $lib = Get-Library
    $names = @{}
    foreach ($c in (Get-All $lib '/collections')) { $names[$c.key] = $c.data.name }
    if (-not $names.ContainsKey($coll)) { Die "No collection with key $coll in this library. Run: collections" }
    Write-Host "Collection $coll : $($names[$coll])"
    $plan = @()
    foreach ($k in $keys) {
        $r = Invoke-Zotero GET "/$lib/items/$k"
        $d = $r.Data.data
        if ($d.parentItem) { Write-Host "SKIP $k : a note or attachment, not a top-level item (file its parent item instead)"; continue }
        $current = @($d.collections | Where-Object { $_ })
        $label = (@($current | ForEach-Object { if ($names.ContainsKey($_)) { $names[$_] } else { $_ } }) -join ', ')
        if (-not $label) { $label = '(unfiled)' }
        if ($current -contains $coll) { Write-Host "ALREADY THERE $k : $($d.title)"; continue }
        Write-Host "PLAN $k : $($d.title)"
        Write-Host "     now in: $label"
        $plan += [pscustomobject]@{ Key = $k; Version = [string]$r.Data.version; Collections = [string[]](@($current) + $coll) }
    }
    if ($plan.Count -eq 0) { return }
    if (-not $yes) { Write-Host ''; Write-Host 'Preview only - nothing was written. Repeat the command with --yes to file these items.'; return }
    foreach ($p in $plan) {
        $null = Invoke-Zotero PATCH "/$lib/items/$($p.Key)" -Body @{ collections = $p.Collections } -Extra @{ 'If-Unmodified-Since-Version' = $p.Version }
        Write-Host "Filed $($p.Key)"
    }
}

function Cmd-Help {
@'
Commands (run as  .\zotero.cmd <command>):
  setup                       one time: enter your key (hidden) and choose the library
                              (double-click setup-windows.bat instead of typing this)
  test                        check the connection (read only)
  collections                 list collections with their keys
  list [--collection KEY] [--tag NAME]
                              list items
  has DOI [DOI ...]           say which DOIs are already in the library
  add-doi DOI [DOI ...] [--collection KEY] [--yes]
                              look each DOI up on Crossref, preview, and add with --yes
                              (journal articles, book chapters, conference papers,
                              preprints, books)
  file ITEMKEY [ITEMKEY ...] --collection KEY [--yes]
                              put items already in the library into a collection
                              (keeps their other collections; makes no copies).
                              Preview unless --yes.
  tag ITEMKEY tag [tag ...] [--yes]
                              add tags such as read-full, abstract-only, to-pull
                              (adds only; never removes). Preview unless --yes.
There is no delete command.
'@ | Write-Host
}

switch ($Command) {
    'setup'       { Cmd-Setup }
    'test'        { Cmd-Test }
    'collections' { Cmd-Collections }
    'list'        { Cmd-List }
    'has'         { Cmd-Has }
    'add-doi'     { Cmd-AddDoi }
    'file'        { Cmd-File }
    'tag'         { Cmd-Tag }
    default       { Cmd-Help }
}
