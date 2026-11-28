# Read MSI tables without invoking Windows Installer repair or installation.
function Read-MsiRows([object]$Database, [string]$Query, [string[]]$Columns) {
  $view=$Database.OpenView($Query)
  try {
    [void]$view.Execute()
    while($record=$view.Fetch()) {
      $row=[ordered]@{}
      for($i=0;$i -lt $Columns.Length;$i++){$row[$Columns[$i]]=$record.StringData($i+1)}
      [pscustomobject]$row
    }
  } finally {[void]$view.Close()}
}
