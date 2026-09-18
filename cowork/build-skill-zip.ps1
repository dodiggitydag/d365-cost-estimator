# Builds the shareable Copilot Cowork skill zip(s).
#
#   .\build-skill-zip.ps1                 public zip + one zip per cowork\overlays\<id>\
#   .\build-skill-zip.ps1 -Public         public zip only
#   .\build-skill-zip.ps1 -Overlay acme   that overlay's zip only
#
# Output: cowork\dist\d365-cost-estimate.zip           (public)
#         cowork\dist\<skill-name>.<overlay-id>.zip    (per overlay)
#
# The public skill folder (skills\d365-cost-estimate) is never modified. Each build stages
# a copy under dist\stage\, drops in the current estimator.html, applies the overlay (if
# any), and zips the result. See README.md -> "Customize for your organization" for the
# overlay format. The public build fails if any term listed in an overlay's
# forbidden-terms.txt appears in the staged files - that is how organization-specific
# content is kept out of the public artifact.

[CmdletBinding()]
param(
  # Overlay ids (folder names under cowork\overlays) or paths to overlay folders.
  [string[]]$Overlay,
  # Build only the public zip.
  [switch]$Public,
  # Skip the forbidden-terms scan on the public build (troubleshooting only).
  [switch]$SkipScan
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$coworkDir   = $PSScriptRoot
$repoRoot    = Split-Path $coworkDir -Parent
$skillDir    = Join-Path $coworkDir 'skills\d365-cost-estimate'
$overlaysDir = Join-Path $coworkDir 'overlays'
$distDir     = Join-Path $coworkDir 'dist'
$stageRoot   = Join-Path $distDir 'stage'
$estimator   = Join-Path $repoRoot 'estimator.html'

$textExtensions = @('.md', '.json', '.txt', '.html', '.yaml', '.yml')
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# ---------------------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------------------

function Read-Text([string]$Path) { [System.IO.File]::ReadAllText($Path) }
function Write-Text([string]$Path, [string]$Content) {
  [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Replace-Literal([string]$Text, [string]$Pattern, [string]$Replacement) {
  # Regex replace whose replacement is taken literally ($ signs in snippets stay put).
  $evaluator = [System.Text.RegularExpressions.MatchEvaluator] { param($m) $Replacement }
  return [regex]::Replace($Text, $Pattern, $evaluator, 'Multiline')
}

function Split-FrontMatter([string]$Skill) {
  # Returns @{ Front = <yaml between the --- fences>; Body = <everything after> }
  $m = [regex]::Match($Skill, '\A---\r?\n(?<front>.*?)\r?\n---\r?\n', 'Singleline')
  if (-not $m.Success) { throw 'SKILL.md has no YAML frontmatter block' }
  return @{ Front = $m.Groups['front'].Value; Body = $Skill.Substring($m.Length) }
}

function Get-SkillName([string]$Skill) {
  $fm = Split-FrontMatter $Skill
  $m = [regex]::Match($fm.Front, '^name:\s*(.+?)\s*$', 'Multiline')
  if (-not $m.Success) { throw 'SKILL.md frontmatter has no name:' }
  return $m.Groups[1].Value
}

function Apply-FrontMatterOverrides([string]$Skill, [string]$OverlayJsonPath) {
  $o = Get-Content $OverlayJsonPath -Raw | ConvertFrom-Json
  $fm = Split-FrontMatter $Skill
  $front = $fm.Front

  if ($o.PSObject.Properties['name']) {
    $front = Replace-Literal $front '^name:.*$' ("name: " + $o.name)
  }
  if ($o.PSObject.Properties['description']) {
    $lines = ($o.description.Trim() -split "\r?\n") | ForEach-Object { '  ' + $_.Trim() }
    $block = "description: |`n" + ($lines -join "`n")
    # description: is either a one-liner or a `|` block running until the next top-level key.
    $front = Replace-Literal $front '^description:.*(?:\r?\n[ \t]+.*)*' $block
  }
  if ($o.PSObject.Properties['metadata']) {
    foreach ($key in @('author', 'version')) {
      if (-not $o.metadata.PSObject.Properties[$key]) { continue }
      $value = [string]$o.metadata.$key
      if ($key -eq 'version') { $value = '"' + $value + '"' }
      $pattern = '^([ \t]+)' + $key + ':.*$'
      if ($front -notmatch "(?m)$pattern") {
        Write-Warning "overlay.json sets metadata.$key but SKILL.md has no such key - skipped"
        continue
      }
      $line = "`${1}" + $key + ': ' + $value.Replace('$', '$$')
      $front = [regex]::Replace($front, $pattern, $line, 'Multiline')
    }
  }
  return "---`n$front`n---`n" + $fm.Body
}

function Apply-Snippets([string]$Skill, [string]$SnippetDir) {
  # Each SKILL.md.d\<anchor>.md replaces the line `<!-- overlay:<anchor> -->` in SKILL.md.
  foreach ($file in Get-ChildItem $SnippetDir -Filter '*.md' -File) {
    $anchor  = $file.BaseName
    $pattern = '^[ \t]*<!-- overlay:' + [regex]::Escape($anchor) + ' -->[ \t]*$'
    if ($Skill -notmatch "(?m)$pattern") {
      throw (("Overlay snippet '{0}' has no anchor <!-- overlay:{1} --> in SKILL.md. " +
              "The public SKILL.md may have changed - diff it against the version you last built from.") -f $file.Name, $anchor)
    }
    $snippet = (Read-Text $file.FullName).Trim()
    $Skill = Replace-Literal $Skill $pattern $snippet
  }
  return $Skill
}

function Remove-UnusedAnchors([string]$Skill) {
  return [regex]::Replace($Skill, '^[ \t]*<!-- overlay:[A-Za-z0-9_-]+ -->[ \t]*\r?\n?', '', 'Multiline')
}

function Resolve-OverlayDir([string]$IdOrPath) {
  if (Test-Path $IdOrPath -PathType Container) { return (Resolve-Path $IdOrPath).Path }
  $candidate = Join-Path $overlaysDir $IdOrPath
  if (Test-Path $candidate -PathType Container) { return (Resolve-Path $candidate).Path }
  throw "Overlay '$IdOrPath' not found (looked for a folder at that path and under $overlaysDir)"
}

function Get-ForbiddenTerms {
  $terms = @()
  if (Test-Path $overlaysDir) {
    foreach ($dir in Get-ChildItem $overlaysDir -Directory) {
      $f = Join-Path $dir.FullName 'forbidden-terms.txt'
      if (Test-Path $f) {
        $terms += Get-Content $f | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') }
      }
    }
  }
  return @($terms | Sort-Object -Unique)
}

function Test-ForbiddenTerms([string]$StageDir, [string[]]$Terms) {
  if ($Terms.Count -eq 0) {
    Write-Host 'Forbidden-terms scan: no overlays\*\forbidden-terms.txt found - skipped'
    return
  }
  $escaped = $Terms | ForEach-Object { [regex]::Escape($_) }
  $rx = New-Object regex (('\b(?:' + ($escaped -join '|') + ')\b'), 'IgnoreCase')
  $hits = @()
  $files = Get-ChildItem $StageDir -Recurse -File | Where-Object { $textExtensions -contains $_.Extension.ToLower() }
  foreach ($file in $files) {
    $lineNo = 0
    foreach ($line in [System.IO.File]::ReadLines($file.FullName)) {
      $lineNo++
      $m = $rx.Match($line)
      if ($m.Success) {
        $rel = $file.FullName.Substring($StageDir.Length).TrimStart('\')
        $hits += ('{0}:{1}: "{2}"' -f $rel, $lineNo, $m.Value)
      }
    }
  }
  if ($hits.Count -gt 0) {
    throw ("Public build contains forbidden terms:`n  " + ($hits -join "`n  ") +
           "`nMove the content into an overlay, or fix the source.")
  }
  Write-Host ("Forbidden-terms scan: clean ({0} terms checked)" -f $Terms.Count)
}

function Build-Skill([string]$OverlayDir) {
  # An empty $OverlayDir builds the public skill.
  $work = Join-Path $stageRoot '_work'
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  New-Item -ItemType Directory -Force $work | Out-Null

  Copy-Item (Join-Path $skillDir '*') $work -Recurse -Force
  Copy-Item $estimator (Join-Path $work 'estimator.html') -Force

  $skillPath = Join-Path $work 'SKILL.md'
  $skill = Read-Text $skillPath
  $overlayId = ''

  if ($OverlayDir) {
    $overlayId = Split-Path $OverlayDir -Leaf
    Write-Host "Applying overlay '$overlayId' from $OverlayDir"

    $overlayJson = Join-Path $OverlayDir 'overlay.json'
    if (Test-Path $overlayJson) { $skill = Apply-FrontMatterOverrides $skill $overlayJson }

    $snippetDir = Join-Path $OverlayDir 'SKILL.md.d'
    if (Test-Path $snippetDir) { $skill = Apply-Snippets $skill $snippetDir }

    # Every other file is copied over the staged skill (same relative path = replace).
    $skip = @('overlay.json', 'forbidden-terms.txt', 'README.md')
    foreach ($file in Get-ChildItem $OverlayDir -Recurse -File) {
      $rel = $file.FullName.Substring($OverlayDir.Length).TrimStart('\')
      if ($rel.StartsWith('SKILL.md.d\')) { continue }
      if ($skip -contains $rel) { continue }
      if ($rel -eq 'SKILL.md') { throw 'Overlays may not replace SKILL.md wholesale - use SKILL.md.d\<anchor>.md snippets' }
      $dest = Join-Path $work $rel
      New-Item -ItemType Directory -Force (Split-Path $dest -Parent) | Out-Null
      Copy-Item $file.FullName $dest -Force
      Write-Host "  + $rel"
    }
  }

  $skill = Remove-UnusedAnchors $skill
  Write-Text $skillPath $skill

  $name  = Get-SkillName $skill
  $label = $name
  if ($OverlayDir) { $label = "$name.$overlayId" }

  # dist\stage\<label>\<name>\ - the inner folder is what gets zipped, so the archive root
  # is <name>\SKILL.md; the label keeps public and overlay builds from sharing a folder.
  $stageParent = Join-Path $stageRoot $label
  if (Test-Path $stageParent) { Remove-Item $stageParent -Recurse -Force }
  New-Item -ItemType Directory -Force $stageParent | Out-Null
  $stageDir = Join-Path $stageParent $name
  Move-Item $work $stageDir

  if (-not $OverlayDir -and -not $SkipScan) { Test-ForbiddenTerms $stageDir (Get-ForbiddenTerms) }

  $zipPath = Join-Path $distDir "$label.zip"
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  # Zip the staged folder itself so the archive root contains <name>\SKILL.md.
  Compress-Archive -Path $stageDir -DestinationPath $zipPath

  $zipMB = (Get-Item $zipPath).Length / 1MB
  Write-Host ("Built {0} ({1:N1} MB)" -f $zipPath, $zipMB)
  return $zipPath
}

# ---------------------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------------------

if (-not (Test-Path $estimator)) { throw "estimator.html not found at $estimator - run 'npm run build' first" }
$sizeMB = (Get-Item $estimator).Length / 1MB
if ($sizeMB -gt 5) { throw ("estimator.html is {0:N1} MB - exceeds the 5 MB companion-file limit" -f $sizeMB) }

# Older versions of this script copied estimator.html into the source skill folder.
$stale = Join-Path $skillDir 'estimator.html'
if (Test-Path $stale) { Remove-Item $stale -Force }

New-Item -ItemType Directory -Force $distDir | Out-Null
New-Item -ItemType Directory -Force $stageRoot | Out-Null

$built = @()
if ($Overlay) {
  foreach ($o in $Overlay) { $built += Build-Skill (Resolve-OverlayDir $o) }
} else {
  $built += Build-Skill ''
  if (-not $Public -and (Test-Path $overlaysDir)) {
    foreach ($dir in Get-ChildItem $overlaysDir -Directory) { $built += Build-Skill $dir.FullName }
  }
}

Write-Host ''
Write-Host 'Upload in Cowork: Customize > Skills > Add (arrow) > Upload skill. Then Share > Specific users.'
Write-Host 'Re-uploading a skill with the same name creates a numbered duplicate - delete the old one first.'
