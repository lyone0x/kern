# Test copies only: use independent MSI identity, registry and shortcuts so a
# maintainer's real Kern installation and notes can coexist with native UI tests.
. (Join-Path $PSScriptRoot 'msi.ps1')
function Copy-IsolatedMsi([string]$Source,[string]$Target,[string]$Name,[string]$UpgradeCode,[string]$Scope) {
  Copy-Item -LiteralPath $Source -Destination $Target
  $installer=New-Object -ComObject WindowsInstaller.Installer
  $database=$installer.OpenDatabase($Target,1)
  function Update-Row([string]$Table,[string]$Primary,[string]$Key,[string]$Column,[string]$Value) {
    $escaped=$Key.Replace("'","''")
    $view=$database.OpenView("UPDATE ``$Table`` SET ``$Column`` = ? WHERE ``$Primary`` = '$escaped'")
    try {$record=$installer.CreateRecord(1);$record.StringData(1)=$Value;[void]$view.Execute($record)} finally {[void]$view.Close()}
  }
  $product='{'+[guid]::NewGuid().ToString().ToUpperInvariant()+'}'
  $registry='Software\KernInstallerQA\'+$Scope
  $class='KernInstallerQA.'+$Scope
  try {
    Update-Row 'Property' 'Property' 'ProductCode' 'Value' $product
    Update-Row 'Property' 'Property' 'ProductName' 'Value' $Name
    Update-Row 'Property' 'Property' 'UpgradeCode' 'Value' $UpgradeCode
    $upgrades=@(Read-MsiRows $database 'SELECT `VersionMin`, `VersionMax`, `Language`, `Attributes`, `Remove`, `ActionProperty` FROM `Upgrade`' @('Minimum','Maximum','Language','Attributes','Remove','Property'))
    $delete=$database.OpenView('DELETE FROM `Upgrade`');try{[void]$delete.Execute()}finally{[void]$delete.Close()}
    foreach($row in $upgrades){
      $insert=$database.OpenView('INSERT INTO `Upgrade` (`UpgradeCode`, `VersionMin`, `VersionMax`, `Language`, `Attributes`, `Remove`, `ActionProperty`) VALUES (?, ?, ?, ?, ?, ?, ?)')
      try {
        $record=$installer.CreateRecord(7);$record.StringData(1)=$UpgradeCode
        $record.StringData(2)=$row.Minimum;$record.StringData(3)=$row.Maximum;$record.StringData(4)=$row.Language
        $record.IntegerData(5)=[int]$row.Attributes;$record.StringData(6)=$row.Remove;$record.StringData(7)=$row.Property
        [void]$insert.Execute($record)
      } finally {[void]$insert.Close()}
    }
    foreach($row in @(Read-MsiRows $database 'SELECT `Component`, `ComponentId` FROM `Component`' @('ID','Guid'))) {
      $sha=[Security.Cryptography.SHA256]::Create()
      try {$bytes=$sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Scope+':'+$row.ID))} finally {$sha.Dispose()}
      [byte[]]$guidBytes=$bytes[0..15]
      $mapped='{'+(New-Object Guid(,$guidBytes)).ToString().ToUpperInvariant()+'}'
      Update-Row 'Component' 'Component' $row.ID 'ComponentId' $mapped
    }
    foreach($row in @(Read-MsiRows $database 'SELECT `Registry`, `Key`, `Name` FROM `Registry`' @('ID','Key','Name'))) {
      $key=$row.Key.Replace('Software\Kern\Installer',$registry).Replace('Software\Classes\Kern.Markdown','Software\Classes\'+$class).Replace('Software\Classes\.md\','Software\Classes\.kernqa'+$Scope+'\')
      if($key -eq $row.Key){throw ('Unisolated registry row: '+$row.Key)}
      Update-Row 'Registry' 'Registry' $row.ID 'Key' $key
      if($row.Name -eq 'Kern.Markdown'){Update-Row 'Registry' 'Registry' $row.ID 'Name' $class}
    }
    foreach($row in @(Read-MsiRows $database 'SELECT `Signature_`, `Key` FROM `RegLocator`' @('ID','Key'))) {
      $key=$row.Key.Replace('Software\Kern\Installer',$registry)
      if($key -eq $row.Key){throw ('Unisolated registry search: '+$row.Key)}
      Update-Row 'RegLocator' 'Signature_' $row.ID 'Key' $key
    }
    $tables=@(Read-MsiRows $database 'SELECT `Name` FROM `_Tables`' @('Name')).Name
    if('Shortcut' -in $tables) {
      foreach($row in @(Read-MsiRows $database 'SELECT `Shortcut` FROM `Shortcut`' @('ID'))){Update-Row 'Shortcut' 'Shortcut' $row.ID 'Name' $Name}
      Update-Row 'Directory' 'Directory' 'KernProgramMenu' 'DefaultDir' $Name
    }
    Update-Row 'Directory' 'Directory' 'INSTALLFOLDER' 'DefaultDir' $Name
    $summary=$database.SummaryInformation(20);$summary.Property(9)='{'+[guid]::NewGuid().ToString().ToUpperInvariant()+'}';[void]$summary.Persist()
    [void]$database.Commit()
    return [pscustomobject]@{ProductCode=$product;UpgradeCode=$UpgradeCode;Name=$Name;Registry=$registry;Class=$class;Path=$Target}
  } catch {
    $errorRecord=$installer.LastErrorRecord()
    if($errorRecord){Write-Host ('MSI isolation diagnostic: '+$errorRecord.FormatText())}
    throw
  } finally {
    if($summary){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($summary)}
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($database)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($installer)
  }
}
