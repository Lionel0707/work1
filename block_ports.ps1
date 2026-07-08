$ErrorActionPreference = 'Stop'
$rules = @(
  @{Name='Block_TCP_135'; Port=135},
  @{Name='Block_TCP_2179'; Port=2179},
  @{Name='Block_TCP_8080'; Port=8080}
)
foreach ($rule in $rules) {
  netsh advfirewall firewall delete rule name=$($rule.Name) 2>$null | Out-Null
  netsh advfirewall firewall add rule name=$($rule.Name) dir=in action=block protocol=TCP localport=$($rule.Port) | Out-Null
}
netsh advfirewall firewall show rule name=all | Select-String 'Block_TCP_135|Block_TCP_2179|Block_TCP_8080'
