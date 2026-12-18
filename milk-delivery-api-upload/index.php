<?php
declare(strict_types=1);

/**
 * Milk Delivery Management REST API.
 * PHP 8.1+, PDO MySQL. Put this folder behind HTTPS in production.
 */
// Optional local .env loader. Keep .env outside public web root where possible.
// Values are stored in $APP_ENV because some shared hosts disable putenv().
$APP_ENV = [];
$envFile = __DIR__ . '/.env';
if (is_file($envFile) && is_readable($envFile)) {
  foreach (file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $line=trim($line);
    if ($line==='' || str_starts_with($line,'#') || !str_contains($line,'=')) continue;
    [$key,$value]=explode('=',$line,2);
    $key=trim($key);
    $value=trim($value);
    $value=trim($value, "\"'");
    if ($key==='') continue;
    $APP_ENV[$key]=$value;
    if (getenv($key)===false) @putenv($key.'='.$value);
  }
}
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: ' . (getenv('CORS_ORIGIN') ?: ($APP_ENV['CORS_ORIGIN'] ?? '*')));
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Authorization, X-API-Key, X-Hub-Signature-256');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function out(int $status, array $body): never { http_response_code($status); echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; }
function body(): array { $v=json_decode(file_get_contents('php://input'), true); return is_array($v) ? $v : []; }
function bearerToken(array $input = []): string {
  $candidates = [
    $_SERVER['HTTP_AUTHORIZATION'] ?? '',
    $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '',
    $_SERVER['HTTP_X_AUTHORIZATION'] ?? '',
    $_GET['access_token'] ?? '',
    $_GET['token'] ?? '',
    $input['access_token'] ?? '',
    $input['token'] ?? '',
  ];
  if (function_exists('apache_request_headers')) {
    $h = apache_request_headers();
    foreach (['Authorization', 'X-Authorization'] as $key) {
      if (!empty($h[$key])) $candidates[] = $h[$key];
      foreach ($h as $k => $v) if (strcasecmp((string)$k, $key) === 0 && $v) $candidates[] = $v;
    }
  }
  foreach ($candidates as $raw) {
    $token = trim(preg_replace('/^Bearer\s+/i', '', (string)$raw));
    if ($token !== '') return $token;
  }
  return '';
}
function envv(string $key, string $default=''): string {
  global $APP_ENV;
  if (array_key_exists($key, $APP_ENV) && $APP_ENV[$key] !== '') return (string)$APP_ENV[$key];
  $g = getenv($key);
  return $g !== false ? (string)$g : $default;
}
function sameId($a, $b): bool {
  if ($a===null || $b===null || $a==='' || $b==='') return false;
  return (string)$a === (string)$b;
}
function tableExists(PDO $pdo, string $table): bool {
  $q=$pdo->prepare('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? LIMIT 1');
  $q->execute([$table]);
  return (bool)$q->fetchColumn();
}
function columnExists(PDO $pdo, string $table, string $column): bool {
  $q=$pdo->prepare('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=? LIMIT 1');
  $q->execute([$table,$column]);
  return (bool)$q->fetchColumn();
}
function usersHaveCustomerLink(PDO $pdo): bool {
  try {
    $col=$pdo->query("SHOW COLUMNS FROM users LIKE 'customer_record_id'")->fetch();
    return is_array($col);
  } catch (Throwable $e) { return false; }
}
function customerRoleReady(PDO $pdo): bool {
  try {
    if (!usersHaveCustomerLink($pdo)) return false;
    $col=$pdo->query("SHOW COLUMNS FROM users LIKE 'role'")->fetch();
    return str_contains(strtolower((string)($col['Type'] ?? '')), 'customer');
  } catch (Throwable $e) { return false; }
}
function isDuplicateKey(Throwable $e): bool {
  return str_contains(strtolower($e->getMessage()),'duplicate') || (string)$e->getCode()==='23000';
}
function customerIdsByLoginUser(PDO $pdo, bool $reset=false): array {
  static $map=null;
  if ($reset) { $map=null; return []; }
  if ($map!==null) return $map;
  $map=[];
  try {
    foreach ($pdo->query("SELECT record_id, payload FROM app_records WHERE resource='customers'") as $row) {
      $payload=json_decode((string)$row['payload'], true);
      $uid=is_array($payload) ? trim((string)($payload['loginUserId'] ?? '')) : '';
      if ($uid!=='') $map[$uid]=(string)$row['record_id'];
    }
  } catch (Throwable $e) {}
  return $map;
}
function rememberCustomerLogin(PDO $pdo, string $userId, string $customerRecordId): void {
  if ($userId==='' || $customerRecordId==='') return;
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='customers' AND record_id=?");
  $q->execute([$customerRecordId]);
  $row=$q->fetch();
  if (!$row) return;
  $payload=json_decode((string)$row['payload'], true);
  if (!is_array($payload)) $payload=['id'=>$customerRecordId];
  $payload['id']=$customerRecordId;
  $payload['loginUserId']=$userId;
  unset($payload['password'], $payload['password_hash'], $payload['email']);
  $pdo->prepare('UPDATE app_records SET payload=? WHERE resource=\'customers\' AND record_id=?')
    ->execute([json_encode($payload, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), $customerRecordId]);
  customerIdsByLoginUser($pdo, true);
}
function ensureCustomerLoginSchema(PDO $pdo): void {
  static $done=false;
  if ($done) return;
  $done=true;
  try {
    $col=$pdo->query("SHOW COLUMNS FROM users LIKE 'role'")->fetch();
    $type=strtolower((string)($col['Type'] ?? ''));
    if ($type!=='' && !str_contains($type, 'customer')) {
      $pdo->exec("ALTER TABLE users MODIFY COLUMN role ENUM('admin','delivery','customer') NOT NULL");
    }
    if (!usersHaveCustomerLink($pdo)) {
      $pdo->exec('ALTER TABLE users ADD COLUMN customer_record_id VARCHAR(100) NULL');
      try { $pdo->exec('ALTER TABLE users ADD UNIQUE KEY uq_users_customer_record (customer_record_id)'); } catch (Throwable $e) {}
    }
  } catch (Throwable $e) { /* The DB user may not have ALTER. Customer login still uses the current columns. */ }
  try {
    if (!tableExists($pdo,'login')) {
      $pdo->exec("CREATE TABLE IF NOT EXISTS login (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id VARCHAR(64) NULL,
        role ENUM('admin','delivery','customer') NULL,
        password_hash VARCHAR(255) NULL,
        success TINYINT(1) NOT NULL DEFAULT 0,
        event ENUM('signin','password') NOT NULL DEFAULT 'signin',
        signed_in_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_login_user (user_id),
        INDEX idx_login_signed (signed_in_at)
      ) ENGINE=InnoDB");
    }
  } catch (Throwable $e) {}
}
function publicUser(PDO $pdo, array $u): array {
  unset($u['password_hash']);
  $u['areaId']=$u['area_id'] ?? ($u['areaId'] ?? null);
  unset($u['area_id']);
  $u['customerRecordId']=$u['customer_record_id'] ?? ($u['customerRecordId'] ?? null);
  unset($u['customer_record_id']);
  if ($u['customerRecordId']==='') $u['customerRecordId']=null;
  $area=(string)($u['areaId'] ?? '');
  if (($u['customerRecordId']===null || $u['customerRecordId']==='') && str_starts_with($area, 'customer:')) {
    $u['customerRecordId']=substr($area, 9);
  }
  if ($u['customerRecordId']===null || $u['customerRecordId']==='') {
    $mapped=customerIdsByLoginUser($pdo)[(string)($u['id'] ?? '')] ?? '';
    if ($mapped!=='') $u['customerRecordId']=$mapped;
  }
  if (!empty($u['customerRecordId']) && ($u['role'] ?? '')!=='admin') $u['role']='customer';
  if (str_starts_with($area, 'customer:')) $u['areaId']=null;
  if (isset($u['active'])) $u['active']=(int)$u['active'];
  return $u;
}
function userAuthSelect(PDO $pdo): string {
  $link=usersHaveCustomerLink($pdo) ? 'customer_record_id' : 'NULL AS customer_record_id';
  return "id,name,email,password_hash,role,area_id,{$link},active";
}
function userPublicSelect(PDO $pdo): string {
  $link=usersHaveCustomerLink($pdo) ? 'customer_record_id AS customerRecordId' : 'NULL AS customerRecordId';
  return "id,name,email,role,area_id AS areaId,{$link},active";
}
function recordLogin(PDO $pdo, ?string $userId, ?string $role, ?string $passwordHash, bool $success): void {
  if (!tableExists($pdo,'login')) return;
  $q=$pdo->prepare('INSERT INTO login(user_id,role,password_hash,success,event,signed_in_at) VALUES(?,?,?,?,\'signin\',NOW())');
  $q->execute([$userId,$role,$passwordHash,$success?1:0]);
}
function mirrorLoginPassword(PDO $pdo, string $userId, string $role, string $hash): void {
  if (!tableExists($pdo,'login')) return;
  try {
    $pdo->prepare('UPDATE login SET password_hash=?, role=? WHERE user_id=?')->execute([$hash,$role,$userId]);
    $q=$pdo->prepare('SELECT id FROM login WHERE user_id=? LIMIT 1');
    $q->execute([$userId]);
    if (!$q->fetch()) {
      $pdo->prepare('INSERT INTO login(user_id,role,password_hash,success,event,signed_in_at) VALUES(?,?,?,0,\'password\',NOW())')->execute([$userId,$role,$hash]);
    }
  } catch (Throwable $e) { /* users.password_hash already saved; a missing login table must not undo it */ }
}
function changePasswordTogether(PDO $pdo, $userId, string $role, string $hash): void {
  $pdo->beginTransaction();
  try {
    $pdo->prepare('UPDATE users SET password_hash=? WHERE CAST(id AS CHAR)=CAST(? AS CHAR)')->execute([$hash, $userId]);
    $check=$pdo->prepare('SELECT password_hash FROM users WHERE CAST(id AS CHAR)=CAST(? AS CHAR) LIMIT 1');
    $check->execute([$userId]);
    $saved=$check->fetch();
    if (!$saved || (string)($saved['password_hash'] ?? '')!==$hash) throw new RuntimeException('User password was not updated');
    if (tableExists($pdo,'login')) {
      $pdo->prepare('UPDATE login SET password_hash=?, role=? WHERE CAST(user_id AS CHAR)=CAST(? AS CHAR)')->execute([$hash, $role, $userId]);
      $q=$pdo->prepare('SELECT id FROM login WHERE CAST(user_id AS CHAR)=CAST(? AS CHAR) LIMIT 1');
      $q->execute([$userId]);
      if (!$q->fetch()) {
        $pdo->prepare('INSERT INTO login(user_id,role,password_hash,success,event,signed_in_at) VALUES(?,?,?,0,\'password\',NOW())')->execute([(string)$userId,$role,$hash]);
      }
    }
    $pdo->commit();
  } catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $e;
  }
}
function insertUser(PDO $pdo, string $id, string $name, string $email, string $hash, string $role, ?string $areaId, ?string $customerRecordId): string {
  $hasLink=usersHaveCustomerLink($pdo);
  $run=function (?string $useId) use ($pdo,$name,$email,$hash,$role,$areaId,$customerRecordId,$hasLink): string {
    $pdo->beginTransaction();
    try {
      if ($useId!==null && $useId!=='') {
        if ($hasLink) {
          $pdo->prepare('INSERT INTO users(id,name,email,password_hash,role,area_id,customer_record_id) VALUES(?,?,?,?,?,?,?)')->execute([$useId,$name,$email,$hash,$role,$areaId,$customerRecordId]);
        } else {
          $pdo->prepare('INSERT INTO users(id,name,email,password_hash,role,area_id) VALUES(?,?,?,?,?,?)')->execute([$useId,$name,$email,$hash,$role,$areaId]);
        }
        $newId=$useId;
      } else {
        if ($hasLink) {
          $pdo->prepare('INSERT INTO users(name,email,password_hash,role,area_id,customer_record_id) VALUES(?,?,?,?,?,?)')->execute([$name,$email,$hash,$role,$areaId,$customerRecordId]);
        } else {
          $pdo->prepare('INSERT INTO users(name,email,password_hash,role,area_id) VALUES(?,?,?,?,?)')->execute([$name,$email,$hash,$role,$areaId]);
        }
        $newId=(string)$pdo->lastInsertId();
      }
      $pdo->commit();
      return $newId;
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  };
  try { return $run($id); }
  catch (Throwable $e) {
    if (isDuplicateKey($e)) throw $e;
    return $run(null);
  }
}
function customerStorage(PDO $pdo, string $role, ?string $areaId, ?string $linked): array {
  if ($role!=='customer') return ['role'=>$role,'area'=>$areaId,'link'=>null];
  ensureCustomerLoginSchema($pdo);
  $enumOk=false;
  try {
    $col=$pdo->query("SHOW COLUMNS FROM users LIKE 'role'")->fetch();
    $enumOk=str_contains(strtolower((string)($col['Type'] ?? '')), 'customer');
  } catch (Throwable $e) {}
  $marker='customer:'.(string)$linked;
  $markerArea=strlen($marker)<=64 ? $marker : null;
  if ($enumOk && usersHaveCustomerLink($pdo)) return ['role'=>'customer','area'=>null,'link'=>$linked];
  if ($enumOk) return ['role'=>'customer','area'=>$markerArea,'link'=>null];
  return ['role'=>'delivery','area'=>$markerArea,'link'=>null];
}
function customerRecordFrom(array $input): string {
  foreach (['customerRecordId','customer_record_id','customerId'] as $key) {
    if (isset($input[$key]) && trim((string)$input[$key])!=='') return trim((string)$input[$key]);
  }
  return '';
}
function skipKeySet(PDO $pdo): array {
  if (!tableExists($pdo,'skip_requests')) return [];
  $set=[];
  foreach ($pdo->query('SELECT customer_record_id, skip_date FROM skip_requests') as $row) {
    $day=substr((string)$row['skip_date'], 0, 10);
    $set[$day.'|'.(string)$row['customer_record_id']]=true;
  }
  return $set;
}
function hideSkippedDelivery(PDO $pdo, string $rid): void {
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
  $q->execute([$rid]);
  $row=$q->fetch();
  if (!$row) return;
  $old=json_decode((string)$row['payload'], true);
  if (is_array($old) && ($old['status'] ?? '')==='pending') {
    $pdo->prepare("DELETE FROM app_records WHERE resource='deliveries' AND record_id=?")->execute([$rid]);
  }
}
function litresFromQuantity(string $qty): float {
  if (!preg_match('/([0-9]*[.,]?[0-9]+)\s*([a-z]*)/i', $qty, $m)) return 0.0;
  $litres=(float)str_replace(',', '.', $m[1]);
  if (str_starts_with(strtolower($m[2] ?? ''), 'm')) $litres/=1000;
  return $litres;
}
function boyForRestoredStop(PDO $pdo, array $customer, string $date) {
  $customerId=(string)($customer['id'] ?? '');
  foreach ($pdo->query("SELECT payload FROM app_records WHERE resource='substitutions'") as $subRow) {
    $sub=json_decode((string)$subRow['payload'], true);
    if (!is_array($sub) || (string)($sub['date'] ?? '')!==$date) continue;
    foreach (($sub['customerIds'] ?? []) as $cid) {
      if (!sameId($cid, $customerId)) continue;
      $subBoy=trim((string)($sub['substituteBoyId'] ?? ''));
      return $subBoy==='' ? null : $subBoy;
    }
  }
  $boy=$customer['defaultBoyId'] ?? null;
  if ($boy===null || $boy==='') return null;
  foreach ($pdo->query("SELECT payload FROM app_records WHERE resource='leave_requests'") as $lr) {
    $leave=json_decode((string)$lr['payload'], true);
    if (is_array($leave) && sameId($leave['boyId'] ?? null, $boy) && (string)($leave['date'] ?? '')===$date && (string)($leave['status'] ?? '')==='approved') return null;
  }
  return (string)$boy;
}
function restoreDeliveryStop(PDO $pdo, string $customerRecordId, string $date): void {
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='customers' AND record_id=?");
  $q->execute([$customerRecordId]);
  $row=$q->fetch();
  $customer=$row ? json_decode((string)$row['payload'], true) : null;
  if (!is_array($customer)) return;
  $customer['id']=$customerRecordId;
  if (empty($customer['active'])) return;
  $rid=$date.'_'.$customerRecordId;
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
  $q->execute([$rid]);
  $existing=$q->fetch();
  $old=$existing ? json_decode((string)$existing['payload'], true) : null;
  if (is_array($old) && ($old['status'] ?? 'pending')!=='pending') return;
  $litres=litresFromQuantity((string)($customer['milkQuantity'] ?? ''));
  $rate=(float)($customer['ratePerLitre'] ?? 0);
  $record=[
    'id'=>$rid,
    'date'=>$date,
    'customerId'=>$customerRecordId,
    'boyId'=>boyForRestoredStop($pdo, $customer, $date),
    'areaId'=>$customer['areaId'] ?? null,
    'status'=>'pending',
    'expectedLitres'=>$litres,
    'ratePerLitre'=>$rate,
    'amount'=>$litres*$rate,
  ];
  $payload=json_encode(is_array($old) ? array_merge($old, $record) : $record, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
  if ($existing) {
    $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='deliveries' AND record_id=?")->execute([$payload, $rid]);
    return;
  }
  $pdo->prepare("INSERT INTO app_records(resource,record_id,payload) VALUES('deliveries',?,?)")->execute([$rid, $payload]);
}
function undoCustomerSkip(PDO $pdo, bool $isCustomer, string $customerRecordId, string $id): void {
  if (!$isCustomer) out(403, ['error'=>'Only the customer who requested this skip can undo it']);
  if ($customerRecordId==='') out(422, ['error'=>'This login is not linked to a customer record']);
  $q=$pdo->prepare('SELECT id,customer_record_id,skip_date,reason,seen,created_at FROM skip_requests WHERE id=?');
  $q->execute([$id]);
  $row=$q->fetch();
  if (!$row) out(404, ['error'=>'Skip request not found']);
  if ((string)$row['customer_record_id']!==$customerRecordId) out(403, ['error'=>'You can only undo your own skip']);
  $date=substr((string)$row['skip_date'], 0, 10);
  if (!skipIsOpen($date)) out(422, ['error'=>'It is after 8:00 PM today, so tomorrow’s skip cannot be undone.']);
  $pdo->prepare('DELETE FROM skip_requests WHERE id=? AND customer_record_id=?')->execute([$id, $customerRecordId]);
  restoreDeliveryStop($pdo, $customerRecordId, $date);
  out(200, ['ok'=>true, 'deletedId'=>$id, 'date'=>$date]);
}
function skipIsOpen(string $date): bool {
  $tz=new DateTimeZone('Asia/Kolkata');
  $parsed=DateTime::createFromFormat('Y-m-d', $date, $tz);
  if (!$parsed || $parsed->format('Y-m-d')!==$date) return false;
  $now=new DateTime('now', $tz);
  $tomorrow=(clone $now)->modify('+1 day')->format('Y-m-d');
  if ($date>$tomorrow) return true;
  if ($date<$tomorrow) return false;
  $cutoff=DateTime::createFromFormat('Y-m-d H:i:s', $now->format('Y-m-d').' 20:00:00', $tz);
  return $cutoff && $now < $cutoff;
}
function ensureTripTables(PDO $pdo): void {
  $pdo->exec("CREATE TABLE IF NOT EXISTS delivery_trips (
    id VARCHAR(64) PRIMARY KEY,
    boy_id VARCHAR(64) NOT NULL,
    trip_date DATE NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'active',
    km DECIMAL(10,3) NOT NULL DEFAULT 0,
    started_at DATETIME NOT NULL,
    stopped_at DATETIME NULL,
    last_lat DECIMAL(10,7) NULL,
    last_lng DECIMAL(10,7) NULL,
    last_at DATETIME NULL,
    INDEX idx_trips_boy_date (boy_id, trip_date),
    INDEX idx_trips_status (status)
  ) ENGINE=InnoDB");
  $pdo->exec("CREATE TABLE IF NOT EXISTS trip_points (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    trip_id VARCHAR(64) NOT NULL,
    lat DECIMAL(10,7) NOT NULL,
    lng DECIMAL(10,7) NOT NULL,
    recorded_at DATETIME NOT NULL,
    INDEX idx_trip_points_trip (trip_id)
  ) ENGINE=InnoDB");
}
function haversineKm(float $lat1, float $lng1, float $lat2, float $lng2): float {
  $earth=6371.0;
  $dLat=deg2rad($lat2-$lat1);
  $dLng=deg2rad($lng2-$lng1);
  $a=sin($dLat/2)**2 + cos(deg2rad($lat1))*cos(deg2rad($lat2))*sin($dLng/2)**2;
  return 2*$earth*asin(min(1.0, sqrt($a)));
}
function userNameById(PDO $pdo, string $id): string {
  try {
    $q=$pdo->prepare('SELECT name FROM users WHERE CAST(id AS CHAR)=CAST(? AS CHAR) LIMIT 1');
    $q->execute([$id]);
    return (string)($q->fetch()['name'] ?? '');
  } catch (Throwable $e) { return ''; }
}
function mapTripRow(PDO $pdo, array $row): array {
  return [
    'id'=>$row['id'],
    'boyId'=>$row['boy_id'],
    'boyName'=>userNameById($pdo, (string)$row['boy_id']),
    'date'=>substr((string)$row['trip_date'],0,10),
    'status'=>$row['status'],
    'km'=>round((float)$row['km'], 2),
    'startedAt'=>$row['started_at'] ?? null,
    'stoppedAt'=>$row['stopped_at'] ?? null,
    'latitude'=>$row['last_lat']!==null?(float)$row['last_lat']:null,
    'longitude'=>$row['last_lng']!==null?(float)$row['last_lng']:null,
    'lastAt'=>$row['last_at'] ?? null,
  ];
}
function fetchTrip(PDO $pdo, string $id): ?array {
  $q=$pdo->prepare('SELECT id,boy_id,trip_date,status,km,started_at,stopped_at,last_lat,last_lng,last_at FROM delivery_trips WHERE id=? LIMIT 1');
  $q->execute([$id]);
  $row=$q->fetch();
  return is_array($row)?mapTripRow($pdo, $row):null;
}
function mapSkip(array $r): array {
  $date=(string)($r['skip_date'] ?? '');
  if (strlen($date)>10) $date=substr($date,0,10);
  return [
    'id'=>$r['id'],
    'customerRecordId'=>$r['customer_record_id'],
    'date'=>$date,
    'reason'=>$r['reason'],
    'seen'=>(int)$r['seen'],
    'createdAt'=>$r['created_at'] ?? null,
  ];
}
function listSkips(PDO $pdo, ?string $customerRecordId): array {
  if (!tableExists($pdo,'skip_requests')) return [];
  if ($customerRecordId===null) {
    $rows=$pdo->query('SELECT id,customer_record_id,skip_date,reason,seen,created_at FROM skip_requests ORDER BY created_at DESC')->fetchAll();
  } else {
    $q=$pdo->prepare('SELECT id,customer_record_id,skip_date,reason,seen,created_at FROM skip_requests WHERE customer_record_id=? ORDER BY skip_date');
    $q->execute([$customerRecordId]);
    $rows=$q->fetchAll();
  }
  return array_map('mapSkip', $rows);
}
function proofDir(): string {
  $dir=__DIR__.'/uploads/proofs';
  if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
    out(500, ['error'=>'Could not create the delivery photo folder']);
  }
  return $dir;
}
function imageExt(string $bytes): string {
  if (str_starts_with($bytes, "\xFF\xD8\xFF")) return 'jpg';
  if (str_starts_with($bytes, "\x89PNG\r\n\x1A\n")) return 'png';
  if (strlen($bytes)>=12 && str_starts_with($bytes, 'RIFF') && substr($bytes, 8, 4)==='WEBP') return 'webp';
  return '';
}
function requestOrigin(): string {
  $https=(!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS']!=='off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')==='https');
  $host=$_SERVER['HTTP_HOST'] ?? 'localhost';
  $script=$_SERVER['SCRIPT_NAME'] ?? '/index.php';
  return ($https?'https':'http').'://'.$host.$script;
}
function stampDeliveryPhoto(string $bytes, string $litres, string $when): string {
  if (!function_exists('imagecreatefromstring') || $bytes==='') return $bytes;
  $im=@imagecreatefromstring($bytes);
  if (!$im) return $bytes;
  $w=imagesx($im); $h=imagesy($im);
  if ($w<20 || $h<20) { imagedestroy($im); return $bytes; }
  $line1=$litres!=='' ? $litres : 'Delivered';
  $line2=$when;
  $font='';
  foreach (['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf','/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf','C:\\Windows\\Fonts\\arialbd.ttf'] as $candidate) {
    if (is_file($candidate)) { $font=$candidate; break; }
  }
  $white=imagecolorallocate($im, 255, 255, 255);
  $bar=(int)max(120, $h*0.24);
  $shade=imagecolorallocatealpha($im, 0, 0, 0, 50);
  imagefilledrectangle($im, 0, $h-$bar, $w, $h, $shade);
  if ($font!=='' && function_exists('imagettftext')) {
    $size=max(22, (int)($w/16));
    $size2=max(16, (int)($size*0.62));
    if ($size+$size2+48>$bar) {
      $size=max(18, (int)(($bar-48)*0.56));
      $size2=max(14, (int)(($bar-48)*0.40));
    }
    imagettftext($im, $size, 0, 16, $h-$bar+$size+12, $white, $font, $line1);
    imagettftext($im, $size2, 0, 16, $h-16, $white, $font, $line2);
  } else {
    imagestring($im, 5, 12, $h-$bar+12, $line1, $white);
    imagestring($im, 5, 12, $h-$bar+36, $line2, $white);
  }
  ob_start();
  imagejpeg($im, null, 82);
  $out=ob_get_clean();
  imagedestroy($im);
  return is_string($out) && strlen($out)>20 ? $out : $bytes;
}
function saveProofFile(string $bytes): string {
  if ($bytes==='' || strlen($bytes)>5*1024*1024) out(422, ['error'=>'Photo must be a JPEG, PNG, or WebP image of 5 MB or smaller']);
  $ext=imageExt($bytes);
  if ($ext==='') out(422, ['error'=>'Upload a JPEG, PNG, or WebP image']);
  $name=bin2hex(random_bytes(16)).'.'.$ext;
  if (file_put_contents(proofDir().'/'.$name, $bytes)===false) out(500, ['error'=>'Could not store the delivery photo']);
  return $name;
}
function readProofBytes(array $input): string {
  if (!empty($_FILES['photo']['tmp_name']) && is_uploaded_file($_FILES['photo']['tmp_name'])) {
    if ((int)($_FILES['photo']['error'] ?? UPLOAD_ERR_OK)!==UPLOAD_ERR_OK) out(422, ['error'=>'Photo upload failed']);
    $bytes=file_get_contents($_FILES['photo']['tmp_name']);
    return $bytes===false ? '' : $bytes;
  }
  $b64=(string)($input['imageBase64'] ?? '');
  if (str_contains($b64, ',')) $b64=substr($b64, strpos($b64, ',')+1);
  if ($b64==='') return '';
  $bytes=base64_decode($b64, true);
  return $bytes===false ? '' : $bytes;
}
function storeDeliveryProof(PDO $pdo, array $user, string $deliveryId, string $bytes): array {
  if (!tableExists($pdo,'delivery_photos')) out(500, ['error'=>'delivery_photos is missing. Apply backend-php/migrations/2026-11-02-customer-login-photos-skips.sql']);
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
  $q->execute([$deliveryId]);
  $row=$q->fetch();
  if (!$row) out(404, ['error'=>'Delivery record not found']);
  $prior=json_decode((string)$row['payload'], true) ?: [];
  if (($user['role'] ?? '')!=='admin' && !sameId($prior['boyId'] ?? null, $user['id'] ?? null)) {
    out(403, ['error'=>'This delivery is not assigned to you']);
  }
  $name=saveProofFile($bytes);
  $now=date(DATE_ATOM);
  $ins=$pdo->prepare('INSERT INTO delivery_photos(delivery_id,stored_name,url,created_at) VALUES(?,?,?,NOW())');
  $ins->execute([$deliveryId,$name,'']);
  $photoId=(string)$pdo->lastInsertId();
  $url=requestOrigin().'/delivery-photos/'.$photoId;
  $pdo->prepare('UPDATE delivery_photos SET url=? WHERE id=?')->execute([$url,$photoId]);
  $record=array_merge($prior, [
    'status'=>'delivered',
    'proofUri'=>$url,
    'proofPhotoId'=>$photoId,
    'proofCreatedAt'=>$now,
    'deliveredAt'=>$now,
  ]);
  $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='deliveries' AND record_id=?")
    ->execute([json_encode($record, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), $deliveryId]);
  return ['id'=>$photoId,'url'=>$url,'createdAt'=>$now,'item'=>$record];
}
function cleanupOldPhotos(PDO $pdo): array {
  if (!tableExists($pdo,'delivery_photos')) out(500, ['error'=>'delivery_photos is missing. Apply backend-php/migrations/2026-11-02-customer-login-photos-skips.sql']);
  $rows=$pdo->query('SELECT id, delivery_id, stored_name FROM delivery_photos WHERE created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)')->fetchAll();
  $dir=proofDir();
  $deleted=0;
  foreach ($rows as $row) {
    $name=basename((string)$row['stored_name']);
    $path=$dir.'/'.$name;
    if ($name!=='' && is_file($path)) @unlink($path);
    $dq=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
    $dq->execute([(string)$row['delivery_id']]);
    $rec=$dq->fetch();
    if ($rec) {
      $payload=json_decode((string)$rec['payload'], true);
      if (is_array($payload)) {
        $uri=(string)($payload['proofUri'] ?? '');
        $photoId=(string)($payload['proofPhotoId'] ?? '');
        if ($photoId===(string)$row['id'] || str_contains($uri, '/delivery-photos/'.$row['id']) || ($name!=='' && str_contains($uri, $name))) {
          $payload['proofUri']=null;
          $payload['proofPhotoId']=null;
          $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='deliveries' AND record_id=?")
            ->execute([json_encode($payload, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), (string)$row['delivery_id']]);
        }
      }
    }
    $pdo->prepare('DELETE FROM delivery_photos WHERE id=?')->execute([$row['id']]);
    $deleted++;
  }
  return ['deleted'=>$deleted, 'olderThanDays'=>30];
}
function servePhoto(PDO $pdo, array $user, string $photoId): never {
  if (!tableExists($pdo,'delivery_photos')) out(404, ['error'=>'Photo not found']);
  $q=$pdo->prepare('SELECT stored_name, delivery_id FROM delivery_photos WHERE id=?');
  $q->execute([$photoId]);
  $row=$q->fetch();
  if (!$row) out(404, ['error'=>'Photo not found']);
  $dq=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
  $dq->execute([(string)$row['delivery_id']]);
  $delivery=json_decode((string)($dq->fetch()['payload'] ?? 'null'), true);
  $allowed=($user['role'] ?? '')==='admin'
    || (is_array($delivery) && sameId($delivery['boyId'] ?? null, $user['id'] ?? null))
    || (($user['role'] ?? '')==='customer' && is_array($delivery) && (string)($delivery['customerId'] ?? '')===(string)($user['customerRecordId'] ?? ''));
  if (!$allowed) out(403, ['error'=>'You cannot view this photo']);
  $name=basename((string)$row['stored_name']);
  $path=proofDir().'/'.$name;
  if ($name==='' || !is_file($path)) out(404, ['error'=>'Photo file is no longer on the server']);
  $ext=strtolower(pathinfo($name, PATHINFO_EXTENSION));
  $type=$ext==='png' ? 'image/png' : ($ext==='webp' ? 'image/webp' : 'image/jpeg');
  header('Content-Type: '.$type);
  header('Content-Length: '.filesize($path));
  header('Cache-Control: private, max-age=86400');
  readfile($path);
  exit;
}

function whatsappApiKeyOk(): bool {
  $expected = envv('WHATSAPP_API_KEY');
  $got = '';
  $candidates = [$_SERVER['HTTP_X_API_KEY'] ?? ''];
  if (function_exists('apache_request_headers')) {
    foreach (apache_request_headers() as $k => $v) if (strcasecmp((string)$k, 'X-API-Key') === 0) $candidates[] = $v;
  }
  foreach ($candidates as $raw) { $token = trim((string)$raw); if ($token !== '') { $got = $token; break; } }
  if ($expected === '' || $got === '' || strlen($expected) !== strlen($got)) return false;
  return hash_equals($expected, $got);
}
function ensureWhatsappTable(PDO $pdo): void {
  $pdo->exec("CREATE TABLE IF NOT EXISTS whatsapp_messages (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    bill_id VARCHAR(100) NOT NULL,
    message_id VARCHAR(190) NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending',
    error_text TEXT NULL,
    payload JSON NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_wa_bill(bill_id),
    INDEX idx_wa_message(message_id)
  ) ENGINE=InnoDB");
}
function whatsappBill(PDO $pdo, string $billId): ?array {
  $q=$pdo->prepare('SELECT bill_id, message_id, status, error_text FROM whatsapp_messages WHERE bill_id=? LIMIT 1');
  $q->execute([$billId]);
  $row=$q->fetch();
  return is_array($row) ? $row : null;
}
function saveWhatsappBill(PDO $pdo, string $billId, string $status, ?string $messageId, ?string $error): void {
  $q=$pdo->prepare('INSERT INTO whatsapp_messages(bill_id,message_id,status,error_text) VALUES(?,?,?,?)
    ON DUPLICATE KEY UPDATE message_id=COALESCE(VALUES(message_id), message_id), status=VALUES(status), error_text=VALUES(error_text)');
  $q->execute([$billId, $messageId, $status, $error]);
}
function sendWhatsappRaw(array $b, array $payload): string {
  $token = envv('WHATSAPP_TOKEN');
  $phoneId = envv('WHATSAPP_PHONE_NUMBER_ID');
  if ($token === '' || $phoneId === '') out(500, ['error'=>'Server is missing WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID']);
  $ch = curl_init('https://graph.facebook.com/v21.0/'.$phoneId.'/messages');
  curl_setopt_array($ch, [
    CURLOPT_POST=>true,
    CURLOPT_RETURNTRANSFER=>true,
    CURLOPT_TIMEOUT=>20,
    CURLOPT_HTTPHEADER=>['Authorization: Bearer '.$token, 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS=>json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
  ]);
  $raw = curl_exec($ch);
  $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $curlError = curl_error($ch);
  curl_close($ch);
  if ($raw === false) throw new RuntimeException($curlError !== '' ? $curlError : 'WhatsApp request failed');
  $json = json_decode((string)$raw, true);
  if ($code < 200 || $code >= 300) {
    $msg = is_array($json) ? ($json['error']['error_user_msg'] ?? $json['error']['message'] ?? null) : null;
    throw new RuntimeException(is_string($msg) && $msg !== '' ? $msg : 'WhatsApp API error '.$code);
  }
  return (string)($json['messages'][0]['id'] ?? '');
}
function sendWhatsapp(array $b): string {
  $message=trim((string)($b['message'] ?? ''));
  if ($message!=='') {
    try {
      return sendWhatsappRaw($b, [
        'messaging_product'=>'whatsapp',
        'to'=>(string)$b['phone'],
        'type'=>'text',
        'text'=>['preview_url'=>false, 'body'=>$message],
      ]);
    } catch (Throwable $e) { /* free text is blocked outside the 24-hour window; use the template */ }
  }
  return sendWhatsappTemplate($b);
}
function sendWhatsappTemplate(array $b): string {
  $token = envv('WHATSAPP_TOKEN');
  $phoneId = envv('WHATSAPP_PHONE_NUMBER_ID');
  if ($token === '' || $phoneId === '') out(500, ['error'=>'Server is missing WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID']);
  $templateName = envv('WHATSAPP_TEMPLATE_NAME', 'dhaara_a2_invoice');
  $lang = envv('WHATSAPP_TEMPLATE_LANG', 'en_US');
  $template = ['name'=>$templateName, 'language'=>['code'=>$lang]];
  if (envv('WHATSAPP_TEMPLATE_BODY_PARAMS', '1') !== '0') {
    $endKey=(string)($b['periodEnd'] ?? '');
    $monthTs=strtotime($endKey.' 12:00:00');
    $month=$monthTs ? date('F Y', $monthTs) : $endKey;
    $litresRaw=(float)($b['litres'] ?? 0);
    $litresText=rtrim(rtrim(number_format($litresRaw, 2, '.', ''), '0'), '.');
    $amountRaw=(float)($b['amount'] ?? 0);
    $amountText=rtrim(rtrim(number_format($amountRaw, 2, '.', ''), '0'), '.');
    $params = [
      $month,
      $litresText.'L Rs.'.$amountText.'/-',
    ];
    $template['components'] = [[
      'type'=>'body',
      'parameters'=>array_map(static fn(string $text): array => ['type'=>'text', 'text'=>$text], $params),
    ]];
  }
  return sendWhatsappRaw($b, [
    'messaging_product'=>'whatsapp',
    'to'=>(string)$b['phone'],
    'type'=>'template',
    'template'=>$template,
  ]);
}

$method=$_SERVER['REQUEST_METHOD'];
$path=parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$info=(string)($_SERVER['PATH_INFO'] ?? '');
if ($info!=='' && !str_contains($path, $info)) $path=rtrim($path,'/').$info;
$path=preg_replace('#/+#','/',$path);
$path=preg_replace('#/index\.php#','',$path) ?: '/';
if ($path === '/api') $path='/'; elseif (str_starts_with($path, '/api/')) $path=substr($path, 4);
$input=body();

// Works even before the database is connected — use this to confirm the files are live.
if ($path === '/ping' || str_ends_with($path, '/ping')) {
  out(200, ['ok'=>true, 'service'=>'milk-delivery-api', 'php'=>PHP_VERSION]);
}

try {
  $pdo = new PDO(
    'mysql:host='.envv('DB_HOST','127.0.0.1').';port='.envv('DB_PORT','3306').';dbname='.envv('DB_NAME','milkDeliverymanagement').';charset=utf8mb4',
    envv('DB_USER','root'), envv('DB_PASSWORD',''),
    [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC, PDO::ATTR_EMULATE_PREPARES=>false]
  );
} catch (Throwable $e) { out(500, ['ok'=>false, 'error'=>'Database connection failed. Check .env DB_HOST, DB_NAME, DB_USER and DB_PASSWORD.']); }

try {
  $col=$pdo->query("SHOW COLUMNS FROM users LIKE 'area_id'")->fetch();
  $type=strtolower((string)($col['Type'] ?? ''));
  if ($type!=='' && !str_contains($type,'varchar') && !str_contains($type,'text') && !str_contains($type,'char')) {
    $fks=$pdo->query("SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='area_id' AND REFERENCED_TABLE_NAME IS NOT NULL")->fetchAll();
    foreach ($fks as $fk) {
      $name=(string)($fk['CONSTRAINT_NAME'] ?? '');
      if ($name!=='') $pdo->exec('ALTER TABLE users DROP FOREIGN KEY `'.str_replace('`','',$name).'`');
    }
    $pdo->exec('ALTER TABLE users MODIFY area_id VARCHAR(64) NULL');
  }
} catch (Throwable $e) { /* keep serving if migrate is not permitted */ }

if ($path === '/health' || str_ends_with($path, '/health')) out(200,['ok'=>true,'service'=>'milk-delivery-api','db'=>true]);

if ($path === '/send-bill' || $path === '/status') {
  if (!whatsappApiKeyOk()) out(401, ['error'=>'Invalid API key']);
  ensureWhatsappTable($pdo);
  if ($path === '/send-bill' && $method === 'POST') {
    $billId = trim((string)($input['billId'] ?? ''));
    $phone = preg_replace('/\D/', '', (string)($input['phone'] ?? ''));
    if ($billId === '' || !preg_match('/^\d{11,15}$/', $phone)) out(400, ['error'=>'billId and a valid phone (digits with country code) are required']);
    $reminder = !empty($input['reminder']);
    $existing = whatsappBill($pdo, $billId);
    if (!$reminder && is_array($existing) && in_array((string)$existing['status'], ['sent', 'delivered', 'read'], true)) {
      out(200, ['ok'=>true, 'status'=>$existing['status'], 'messageId'=>$existing['message_id'], 'duplicate'=>true]);
    }
    try {
      $input['phone'] = $phone;
      $messageId = sendWhatsapp($input);
      saveWhatsappBill($pdo, $billId, 'sent', $messageId !== '' ? $messageId : null, null);
      out(200, ['ok'=>true, 'status'=>'sent', 'messageId'=>$messageId]);
    } catch (Throwable $e) {
      saveWhatsappBill($pdo, $billId, 'failed', null, $e->getMessage());
      out(502, ['error'=>$e->getMessage()]);
    }
  }
  if ($path === '/status' && $method === 'GET') {
    $ids = array_slice(array_values(array_filter(array_map('trim', explode(',', (string)($_GET['ids'] ?? ''))))), 0, 500);
    $statuses = [];
    if ($ids) {
      $marks = implode(',', array_fill(0, count($ids), '?'));
      $q=$pdo->prepare("SELECT bill_id, status, error_text FROM whatsapp_messages WHERE bill_id IN ($marks)");
      $q->execute($ids);
      foreach ($q->fetchAll() as $row) $statuses[(string)$row['bill_id']] = ['status'=>$row['status'], 'error'=>$row['error_text'] ?: null];
    }
    out(200, ['statuses'=>$statuses]);
  }
  out(404, ['error'=>'Not found']);
}

if ($path === '/auth/login' && $method === 'POST') {
  try {
    $email=strtolower(trim((string)($input['email'] ?? '')));
    $password=(string)($input['password'] ?? '');
    if (!$email || !$password) out(422,['error'=>'Email and password are required']);
    $q=$pdo->prepare('SELECT '.userAuthSelect($pdo).' FROM users WHERE LOWER(email)=? LIMIT 1');
    $q->execute([$email]); $u=$q->fetch();
    $ok=is_array($u) && (int)$u['active'] && !empty($u['password_hash']) && password_verify($password,(string)$u['password_hash']);
    if (!$ok) {
      try { recordLogin($pdo, is_array($u) ? (string)$u['id'] : null, is_array($u) ? (string)$u['role'] : null, is_array($u) ? (string)($u['password_hash'] ?? '') : null, false); }
      catch (Throwable $e) { /* sign-in history must not block the error */ }
      out(401,['error'=>'Invalid email or password']);
    }
    $public=publicUser($pdo,$u);
    try { recordLogin($pdo, (string)$u['id'], (string)$public['role'], (string)($u['password_hash'] ?? ''), true); }
    catch (Throwable $e) { /* sign-in history must not block a valid login */ }
    $token=bin2hex(random_bytes(32)); $hash=hash('sha256',$token);
    $keepDays=(string)($public['role'] ?? '')==='delivery' ? 365 : 30;
    $q=$pdo->prepare('INSERT INTO api_sessions(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(NOW(), INTERVAL '.$keepDays.' DAY))');
    $q->execute([$hash,$u['id']]);
    $public['token']=$token;
    out(200,['user'=>$public,'token'=>$token]);
  } catch (Throwable $e) {
    out(500, ['ok'=>false, 'error'=>'Login failed. Usually the api_sessions table is missing or users columns do not match.', 'detail'=>$e->getMessage()]);
  }
}
if ($path === '/auth/logout' && $method === 'POST') {
  $token=bearerToken($input);
  if ($token) { $q=$pdo->prepare('DELETE FROM api_sessions WHERE token_hash=?'); $q->execute([hash('sha256',$token)]); }
  out(200,['ok'=>true]);
}

$token=bearerToken($input);
if (!$token) out(401,['error'=>'Authentication required']);
$linkCol=usersHaveCustomerLink($pdo) ? 'u.customer_record_id' : 'NULL AS customer_record_id';
$q=$pdo->prepare("SELECT u.id,u.name,u.email,u.role,u.area_id,{$linkCol},u.active FROM api_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>NOW() LIMIT 1");
$q->execute([hash('sha256',$token)]); $user=$q->fetch();
if (!$user || !(int)$user['active']) out(401,['error'=>'Session expired. Please sign in again.']);
if ((string)($user['role'] ?? '')==='delivery') {
  $pdo->prepare('UPDATE api_sessions SET expires_at=DATE_ADD(NOW(), INTERVAL 365 DAY) WHERE token_hash=?')->execute([hash('sha256',$token)]);
}
$user=publicUser($pdo,$user);
$admin=$user['role']==='admin';
$isCustomer=$user['role']==='customer';
$customerRecordId=(string)($user['customerRecordId'] ?? '');

if ($path === '/me' && $method==='GET') out(200,['user'=>$user]);
if ($path === '/my-milk' && $method==='POST') {
  if (!$isCustomer || $customerRecordId==='') out(403, ['error'=>'Only a customer can change daily litres']);
  $qty=trim((string)($input['milkQuantity'] ?? ''));
  if ($qty==='' || strlen($qty)>40 || !preg_match('/\d/', $qty)) out(422, ['error'=>'Enter the daily litres, for example 1 L']);
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='customers' AND record_id=?");
  $q->execute([$customerRecordId]);
  $row=$q->fetch();
  if (!$row) out(404, ['error'=>'Customer record not found']);
  $payload=json_decode((string)$row['payload'], true);
  if (!is_array($payload)) $payload=[];
  $payload['milkQuantity']=$qty;
  $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='customers' AND record_id=?")
    ->execute([json_encode($payload, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), $customerRecordId]);
  out(200, ['item'=>$payload]);
}
if ($path === '/my-payment' && $method==='POST') {
  if (!$isCustomer || $customerRecordId==='') out(403, ['error'=>'Only a customer can report a payment']);
  $billId=trim((string)($input['billId'] ?? ''));
  $ref=trim((string)($input['reference'] ?? ''));
  if ($billId==='') out(422, ['error'=>'Choose a bill']);
  if (strlen($ref)>40) out(422, ['error'=>'The payment reference must be 40 characters or fewer']);
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='bills' AND record_id=?");
  $q->execute([$billId]);
  $row=$q->fetch();
  if (!$row) out(404, ['error'=>'Bill not found']);
  $payload=json_decode((string)$row['payload'], true);
  if (!is_array($payload) || (string)($payload['customerId'] ?? '')!==$customerRecordId) out(403, ['error'=>'This bill is not yours']);
  if (!empty($payload['paid'])) out(422, ['error'=>'This bill is already paid']);
  $payload['paymentStatus']='reported';
  $payload['paymentReportedAt']=date(DATE_ATOM);
  $payload['paymentReference']=$ref;
  $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='bills' AND record_id=?")
    ->execute([json_encode($payload, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES), $billId]);
  out(200, ['item'=>$payload]);
}
if ($path === '/trips' || str_starts_with($path, '/trips/')) {
  ensureTripTables($pdo);
  $today=date('Y-m-d');
  if ($path === '/trips' && $method === 'GET') {
    if ($admin) {
      $date=trim((string)($input['date'] ?? $_GET['date'] ?? $today));
      $q=$pdo->prepare('SELECT id,boy_id,trip_date,status,km,started_at,stopped_at,last_lat,last_lng,last_at FROM delivery_trips WHERE trip_date=? ORDER BY started_at DESC');
      $q->execute([$date]);
      $items=array_map(fn($row)=>mapTripRow($pdo,$row), $q->fetchAll());
      out(200, ['items'=>$items]);
    }
    if ((string)($user['role'] ?? '')==='delivery') {
      $q=$pdo->prepare('SELECT id,boy_id,trip_date,status,km,started_at,stopped_at,last_lat,last_lng,last_at FROM delivery_trips WHERE boy_id=? AND trip_date=? ORDER BY started_at DESC');
      $q->execute([(string)$user['id'], $today]);
      $items=array_map(fn($row)=>mapTripRow($pdo,$row), $q->fetchAll());
      out(200, ['items'=>$items, 'item'=>$items[0] ?? null]);
    }
    if ($isCustomer) {
      if ($customerRecordId==='') out(200, ['item'=>null]);
      $rid=$today.'_'.$customerRecordId;
      $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?");
      $q->execute([$rid]);
      $delivery=json_decode((string)($q->fetch()['payload'] ?? 'null'), true);
      $boyId=(string)($delivery['boyId'] ?? '');
      if ($boyId==='') out(200, ['item'=>null]);
      $q=$pdo->prepare("SELECT id,boy_id,trip_date,status,km,started_at,stopped_at,last_lat,last_lng,last_at FROM delivery_trips WHERE boy_id=? AND trip_date=? AND status='active' ORDER BY started_at DESC LIMIT 1");
      $q->execute([$boyId, $today]);
      $row=$q->fetch();
      out(200, ['item'=>is_array($row)?mapTripRow($pdo,$row):null]);
    }
    out(403, ['error'=>'You cannot view trips']);
  }
  if ($path === '/trips/start' && $method === 'POST') {
    if ((string)($user['role'] ?? '')!=='delivery') out(403, ['error'=>'Only a delivery boy can start a trip']);
    $boyId=(string)$user['id'];
    $q=$pdo->prepare("SELECT id FROM delivery_trips WHERE boy_id=? AND trip_date=? AND status='active' LIMIT 1");
    $q->execute([$boyId, $today]);
    $existing=$q->fetch();
    if ($existing) out(200, ['item'=>fetchTrip($pdo, (string)$existing['id'])]);
    $id='trip_'.bin2hex(random_bytes(8));
    $pdo->prepare('INSERT INTO delivery_trips(id,boy_id,trip_date,status,km,started_at) VALUES(?,?,?,?,0,NOW())')
      ->execute([$id, $boyId, $today, 'active']);
    out(201, ['item'=>fetchTrip($pdo, $id)]);
  }
  if ($path === '/trips/ping' && $method === 'POST') {
    if ((string)($user['role'] ?? '')!=='delivery') out(403, ['error'=>'Only a delivery boy can send location']);
    $lat=(float)($input['latitude'] ?? 0);
    $lng=(float)($input['longitude'] ?? 0);
    if ($lat < -90 || $lat > 90 || $lng < -180 || $lng > 180 || ($lat==0.0 && $lng==0.0)) out(422, ['error'=>'A valid location is required']);
    $boyId=(string)$user['id'];
    $q=$pdo->prepare("SELECT id,last_lat,last_lng,km FROM delivery_trips WHERE boy_id=? AND trip_date=? AND status='active' LIMIT 1");
    $q->execute([$boyId, $today]);
    $row=$q->fetch();
    if (!$row) out(409, ['error'=>'Start the trip before sending location']);
    $add=0.0;
    if ($row['last_lat']!==null && $row['last_lng']!==null) {
      $delta=haversineKm((float)$row['last_lat'], (float)$row['last_lng'], $lat, $lng);
      if ($delta>=0.012 && $delta<2.5) $add=$delta;
    }
    $km=(float)$row['km']+$add;
    $pdo->prepare('UPDATE delivery_trips SET km=?, last_lat=?, last_lng=?, last_at=NOW() WHERE id=?')
      ->execute([$km, $lat, $lng, $row['id']]);
    $pdo->prepare('INSERT INTO trip_points(trip_id,lat,lng,recorded_at) VALUES(?,?,?,NOW())')
      ->execute([$row['id'], $lat, $lng]);
    out(200, ['item'=>fetchTrip($pdo, (string)$row['id'])]);
  }
  if ($path === '/trips/stop' && $method === 'POST') {
    if ((string)($user['role'] ?? '')!=='delivery') out(403, ['error'=>'Only a delivery boy can stop a trip']);
    $boyId=(string)$user['id'];
    $q=$pdo->prepare("SELECT id FROM delivery_trips WHERE boy_id=? AND trip_date=? AND status='active' LIMIT 1");
    $q->execute([$boyId, $today]);
    $row=$q->fetch();
    if (!$row) out(200, ['item'=>null]);
    $pdo->prepare("UPDATE delivery_trips SET status='stopped', stopped_at=NOW() WHERE id=?")->execute([$row['id']]);
    out(200, ['item'=>fetchTrip($pdo, (string)$row['id'])]);
  }
  out(404, ['error'=>'Trip endpoint not found']);
}
if ($path === '/auth/password' && $method==='POST') {
  $current=(string)($input['currentPassword'] ?? '');
  $next=(string)($input['password'] ?? $input['newPassword'] ?? '');
  if ($current==='' || $next==='') out(422,['error'=>'Enter your current password and a new password']);
  if (strlen($next)<8) out(422,['error'=>'Password must be at least 8 characters']);
  if ($current===$next) out(422,['error'=>'Choose a password that is different from the current one']);
  $q=$pdo->prepare('SELECT id, password_hash, active FROM users WHERE id=? LIMIT 1');
  $q->execute([$user['id']]);
  $row=$q->fetch();
  if (!$row) {
    $q=$pdo->prepare('SELECT id, password_hash, active FROM users WHERE CAST(id AS CHAR)=CAST(? AS CHAR) LIMIT 1');
    $q->execute([(string)$user['id']]);
    $row=$q->fetch();
  }
  if (!$row || !(int)$row['active'] || !password_verify($current, (string)($row['password_hash'] ?? ''))) {
    out(401, ['error'=>'Current password is incorrect']);
  }
  try {
    changePasswordTogether($pdo, $row['id'], (string)$user['role'], password_hash($next, PASSWORD_DEFAULT));
  } catch (Throwable $e) {
    out(500, ['error'=>'Could not change the password', 'detail'=>$e->getMessage()]);
  }
  out(200, ['ok'=>true]);
}
if ($path === '/bootstrap' && $method==='GET') {
  // Ensure one fresh pending delivery row per active customer for today's local server date.
  $today=date('Y-m-d');
  $routeDays=[$today, date('Y-m-d', strtotime($today.' +1 day'))];
  $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='customers'"); $q->execute();
  $customers=array_map(fn($r)=>json_decode($r['payload'],true),$q->fetchAll());
  $leaveRows=[];
  foreach ($pdo->query("SELECT payload FROM app_records WHERE resource='leave_requests'") as $lr) {
    $leave=json_decode($lr['payload'],true); if (is_array($leave)) $leaveRows[]=$leave;
  }
  $skips=skipKeySet($pdo);
  foreach ($routeDays as $routeDay) {
    $q=$pdo->prepare("SELECT record_id FROM app_records WHERE resource='deliveries' AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.date'))=?"); $q->execute([$routeDay]);
    $present=array_flip(array_column($q->fetchAll(),'record_id'));
    foreach ($customers as $c) {
      if (empty($c['active']) || empty($c['id'])) continue;
      $rid=$routeDay.'_'.$c['id'];
      if (!empty($skips[$routeDay.'|'.(string)$c['id']])) { hideSkippedDelivery($pdo, $rid); continue; }
      $litres=0.0;
      if (preg_match('/([0-9]*[.,]?[0-9]+)\\s*([a-z]*)/i',(string)($c['milkQuantity'] ?? ''),$m)) {
        $litres=(float)str_replace(',','.',$m[1]); if (str_starts_with(strtolower($m[2] ?? ''),'m')) $litres/=1000;
      }
      $boyId=$c['defaultBoyId'] ?? null;
      foreach ($leaveRows as $leave) { if (sameId($leave['boyId'] ?? null,$boyId) && ($leave['date'] ?? '')===$routeDay && ($leave['status'] ?? '')==='approved') $boyId=null; }
      $record=['id'=>$rid,'date'=>$routeDay,'customerId'=>$c['id'],'boyId'=>$boyId,'areaId'=>$c['areaId'] ?? null,'status'=>'pending','expectedLitres'=>$litres,'ratePerLitre'=>(float)($c['ratePerLitre'] ?? 0),'amount'=>$litres*(float)($c['ratePerLitre'] ?? 0)];
      if (isset($present[$rid])) {
        $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?"); $q->execute([$rid]);
        $old=json_decode((string)($q->fetch()['payload'] ?? 'null'), true);
        if (is_array($old) && ($old['status'] ?? '')==='pending') {
          $record=array_merge($old,$record);
          $pdo->prepare("UPDATE app_records SET payload=? WHERE resource='deliveries' AND record_id=?")->execute([json_encode($record,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),$rid]);
        }
        continue;
      }
      $q=$pdo->prepare("INSERT IGNORE INTO app_records(resource,record_id,payload) VALUES('deliveries',?,?)"); $q->execute([$rid,json_encode($record,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)]);
    }
  }
  $data=[];
  foreach (['areas','customers','deliveries','substitutions','leave_requests','bills'] as $r) {
    $q=$pdo->prepare('SELECT payload FROM app_records WHERE resource=? ORDER BY created_at,record_id'); $q->execute([$r]);
    $data[$r]=array_map(fn($x)=>json_decode($x['payload'],true),$q->fetchAll());
  }
  if ($admin) {
    $q=$pdo->query('SELECT '.userPublicSelect($pdo).' FROM users ORDER BY name');
    $data['users']=$q->fetchAll();
    $data['skip_requests']=listSkips($pdo, null);
  } elseif ($isCustomer) {
    $data['users']=[$user];
    $data['customers']=array_values(array_filter($data['customers'],fn($c)=>(string)($c['id'] ?? '')===$customerRecordId));
    $data['deliveries']=array_values(array_filter($data['deliveries'],fn($d)=>(string)($d['customerId'] ?? '')===$customerRecordId));
    $data['areas']=array_values(array_filter($data['areas'],fn($a)=>in_array($a['id'] ?? null,array_column($data['customers'],'areaId'),true)));
    $data['substitutions']=[];
    $data['leave_requests']=[];
    $data['bills']=array_values(array_filter($data['bills'],fn($b)=>(string)($b['customerId'] ?? '')===$customerRecordId));
    $data['skip_requests']=listSkips($pdo, $customerRecordId);
  } else {
    $data['users']=[$user];
    $uid=$user['id'];
    $data['deliveries']=array_values(array_filter($data['deliveries'],function($d) use ($uid,$skips) {
      if (!sameId($d['boyId'] ?? null,$uid)) return false;
      $key=($d['date'] ?? '').'|'.(string)($d['customerId'] ?? '');
      return ($d['status'] ?? '')==='delivered' || empty($skips[$key]);
    }));
    $assignedIds=array_flip(array_map(fn($d)=>$d['customerId'] ?? '', $data['deliveries']));
    $data['customers']=array_values(array_filter($data['customers'],fn($c)=>sameId($c['defaultBoyId'] ?? null,$uid) || isset($assignedIds[$c['id'] ?? ''])));
    $data['areas']=array_values(array_filter($data['areas'],fn($a)=>($a['id'] ?? null)===($user['areaId'] ?? null) || in_array($a['id'] ?? null,array_column($data['customers'],'areaId'),true)));
    $data['substitutions']=array_values(array_filter($data['substitutions'],fn($s)=>($s['substituteBoyId'] ?? null)===$user['id'] || ($s['originalBoyId'] ?? null)===$user['id']));
    $data['leave_requests']=array_values(array_filter($data['leave_requests'],fn($l)=>($l['boyId'] ?? null)===$user['id']));
    $data['bills']=[];
    $data['skip_requests']=[];
  }
  out(200,['data'=>$data,'serverDate'=>date('Y-m-d')]);
}

if ($path==='/delivery-photos/cleanup' && $method==='POST') {
  if (!$admin) out(403,['error'=>'Admin permission required']);
  out(200, cleanupOldPhotos($pdo));
}
if ($path==='/delivery-photos' && $method==='POST') {
  $deliveryId=trim((string)($_POST['deliveryId'] ?? $input['deliveryId'] ?? $input['id'] ?? ''));
  $bytes=readProofBytes($input);
  if ($deliveryId==='' || $bytes==='') out(422,['error'=>'deliveryId and a photo are required']);
  $litres=trim((string)($input['litresLabel'] ?? ''));
  $taken=trim((string)($input['deliveredAt'] ?? ''));
  try {
    $tz=new DateTimeZone('Asia/Kolkata');
    $dt=$taken!=='' ? new DateTime($taken) : new DateTime('now', $tz);
    $dt->setTimezone($tz);
    $when=$dt->format('d M Y, h:i A');
  } catch (Throwable $e) {
    $when=(new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('d M Y, h:i A');
  }
  if (empty($input['alreadyStamped'])) $bytes=stampDeliveryPhoto($bytes, $litres, $when);
  out(201, storeDeliveryProof($pdo, $user, $deliveryId, $bytes));
}
if (preg_match('#^/delivery-photos/(\d+)/?$#', $path, $photoMatch) && $method==='GET') servePhoto($pdo, $user, $photoMatch[1]);

$allowed=['areas','customers','deliveries','substitutions','leave_requests','bills','users','skip_requests'];
$parts=explode('/',trim($path,'/'));
if (($parts[0] ?? '')==='api') array_shift($parts);
$resource=$parts[0] ?? '';
$id=$parts[1] ?? null;
if (!in_array($resource,$allowed,true)) out(404,['error'=>'Endpoint not found']);
if ($resource==='skip_requests') {
  if (!tableExists($pdo,'skip_requests')) {
    if ($method==='GET') out(200,['items'=>[]]);
    out(500,['error'=>'skip_requests is missing. Apply backend-php/migrations/2026-11-02-customer-login-photos-skips.sql']);
  }
  if ($method==='GET') {
    if ($admin) out(200,['items'=>listSkips($pdo, null)]);
    if ($isCustomer) out(200,['items'=>listSkips($pdo, $customerRecordId)]);
    out(403,['error'=>'Admin permission required']);
  }
  if (($method==='DELETE' || $method==='POST') && $id) {
    $wantsUndo=$method==='DELETE' || !empty($input['undo']) || !empty(($input['item']['undo'] ?? null));
    if ($wantsUndo) undoCustomerSkip($pdo, $isCustomer, $customerRecordId, (string)$id);
    if ($method!=='POST') out(405,['error'=>'Method not allowed']);
    if (!$admin) out(403,['error'=>'Admin permission required']);
    $q=$pdo->prepare('UPDATE skip_requests SET seen=1 WHERE id=?');
    $q->execute([$id]);
    $q=$pdo->prepare('SELECT id,customer_record_id,skip_date,reason,seen,created_at FROM skip_requests WHERE id=?');
    $q->execute([$id]);
    $row=$q->fetch();
    if (!$row) out(404,['error'=>'Skip request not found']);
    out(200,['item'=>mapSkip($row)]);
  }
  if ($method==='POST') {
    if (!$isCustomer) out(403,['error'=>'Only a customer can request a skip']);
    if ($customerRecordId==='') out(422,['error'=>'This login is not linked to a customer record']);
    $patch=$input['item'] ?? $input;
    $date=trim((string)($patch['date'] ?? $patch['skipDate'] ?? ''));
    $reason=trim((string)($patch['reason'] ?? ''));
    $parsed=DateTime::createFromFormat('Y-m-d', $date);
    if (!$parsed || $parsed->format('Y-m-d')!==$date) out(422,['error'=>'Choose a valid date']);
    if (!skipIsOpen($date)) out(422,['error'=>'To skip tomorrow’s milk, send the message by 8:00 PM today. After 8:00 PM that delivery cannot be skipped.']);
    if ($reason==='' || strlen($reason)>500) out(422,['error'=>'Enter a reason (500 characters or fewer)']);
    $skipId='skip_'.bin2hex(random_bytes(6));
    try {
      $pdo->prepare('INSERT INTO skip_requests(id,customer_record_id,skip_date,reason,seen) VALUES(?,?,?,?,0)')->execute([$skipId,$customerRecordId,$date,$reason]);
    } catch (Throwable $e) {
      $dup=str_contains(strtolower($e->getMessage()),'duplicate') || (string)$e->getCode()==='23000';
      if ($dup) out(409,['error'=>'A skip is already requested for that date']);
      out(500,['error'=>'Could not save the skip request','detail'=>$e->getMessage()]);
    }
    hideSkippedDelivery($pdo, $date.'_'.$customerRecordId);
    out(201,['item'=>['id'=>$skipId,'customerRecordId'=>$customerRecordId,'date'=>$date,'reason'=>$reason,'seen'=>0,'createdAt'=>date(DATE_ATOM)]]);
  }
  out(405,['error'=>'Method not allowed']);
}
if ($isCustomer && $method!=='GET') out(403,['error'=>'Your profile is read-only']);
if ($isCustomer && !in_array($resource,['areas','customers','deliveries','bills'],true)) out(403,['error'=>'Admin permission required']);
if (!$admin && !$isCustomer && in_array($resource,['areas','customers','substitutions','bills','users'],true)) {
  if (!(in_array($resource,['areas','customers'],true) && $method==='GET')) out(403,['error'=>'Admin permission required']);
}
if (!$admin && !$isCustomer && $resource==='leave_requests' && !in_array($method,['GET','POST'],true)) out(403,['error'=>'Admin permission required']);
if ($resource==='users') {
  if (!$admin) out(403,['error'=>'Admin permission required']);
  if ($method==='GET') {
    $rows=$pdo->query('SELECT '.userPublicSelect($pdo).' FROM users ORDER BY name')->fetchAll();
    $items=array_map(fn($row)=>publicUser($pdo,$row), $rows);
    out(200,['items'=>$items]);
  }
  $patch=$input['item'] ?? $input;
  if (!is_array($patch)) $patch=$input;
  if (!$id) $id=(string)($input['id'] ?? $patch['id'] ?? '');
  $wantUpdate=in_array($method,['PATCH','PUT'],true)
    || !empty($input['_update']) || !empty($patch['_update'])
    || ($method==='POST' && $id!=='' && ($parts[1] ?? '')!=='');
  $roles=['admin','delivery','customer'];
  if ($method==='POST' && !$wantUpdate) {
    $id=(string)($input['id'] ?? $patch['id'] ?? ('user_'.bin2hex(random_bytes(5))));
    $name=trim((string)($input['name'] ?? $patch['name'] ?? '')); $email=strtolower(trim((string)($input['email'] ?? $patch['email'] ?? '')));
    $password=(string)($input['password'] ?? $patch['password'] ?? ''); $role=(string)($input['role'] ?? $patch['role'] ?? '');
    $linked=customerRecordFrom($input) ?: customerRecordFrom($patch);
    $minLength=$role==='customer'?6:8;
    if (!$name || !filter_var($email,FILTER_VALIDATE_EMAIL) || strlen($password)<$minLength || !in_array($role,$roles,true)) out(422,['error'=>'Name, valid email, password ('.$minLength.'+ chars), and valid role are required']);
    if ($role==='customer') {
      if ($linked==='') out(422,['error'=>'A customer login must include the app customer record id']);
      $q=$pdo->prepare("SELECT record_id FROM app_records WHERE resource='customers' AND record_id=?");
      $q->execute([$linked]);
      if (!$q->fetch()) out(422,['error'=>'No app customer record with that id']);
    } else $linked=null;
    $hash=password_hash($password,PASSWORD_DEFAULT);
    $areaRaw=$input['areaId'] ?? $input['area_id'] ?? $patch['areaId'] ?? $patch['area_id'] ?? null;
    $areaId=($areaRaw===null || $areaRaw==='' || $areaRaw===false) ? null : (string)$areaRaw;
    $plans=[$role==='customer' ? customerStorage($pdo,$role,$areaId,$linked) : ['role'=>$role,'area'=>$areaId,'link'=>null]];
    if ($role==='customer' && $plans[0]['role']!=='delivery') {
      $marker='customer:'.$linked;
      $plans[]=['role'=>'delivery','area'=>strlen($marker)<=64 ? $marker : null,'link'=>null];
    }
    if ($role==='customer' && ($plans[count($plans)-1]['area'] ?? null)!==null) $plans[]=['role'=>'delivery','area'=>null,'link'=>null];
    $createdId='';
    $used=null;
    $lastError='Could not create the user';
    foreach ($plans as $plan) {
      try {
        $createdId=insertUser($pdo,$id,$name,$email,$hash,(string)$plan['role'],$plan['area'],$plan['link']);
        $used=$plan;
        break;
      } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if (isDuplicateKey($e)) out(409,['error'=>'Email or user ID already exists']);
        $lastError=$e->getMessage();
      }
    }
    if ($used===null) out(500,['error'=>'Could not create the user','detail'=>$lastError]);
    if ($role==='customer') {
      try { rememberCustomerLogin($pdo,$createdId,$linked); }
      catch (Throwable $e) {
        $kept=($used['link'] ?? null) || (is_string($used['area'] ?? null) && str_starts_with((string)$used['area'],'customer:'));
        if (!$kept) out(500,['error'=>'Could not create the user','detail'=>$e->getMessage()]);
      }
    }
    mirrorLoginPassword($pdo,$createdId,$role,$hash);
    out(201,['id'=>$createdId,'name'=>$name,'email'=>$email,'role'=>$role,'areaId'=>$role==='customer'?null:$areaId,'customerRecordId'=>$role==='customer'?$linked:null,'active'=>1]);
  }
  if ($wantUpdate && $id) {
    $select=usersHaveCustomerLink($pdo)
      ? 'SELECT id,name,email,role,area_id AS areaId,customer_record_id AS customerRecordId,active FROM users WHERE id=? LIMIT 1'
      : 'SELECT id,name,email,role,area_id AS areaId,NULL AS customerRecordId,active FROM users WHERE id=? LIMIT 1';
    $q=$pdo->prepare($select);
    $q->execute([$id]); $existing=$q->fetch();
    if (!$existing) {
      $select=str_replace('WHERE id=?', 'WHERE CAST(id AS CHAR)=?', $select);
      $q=$pdo->prepare($select);
      $q->execute([(string)$id]); $existing=$q->fetch();
    }
    if (!$existing) out(404,['error'=>'User not found']);
    $visible=publicUser($pdo,$existing);
    $name=trim((string)($patch['name'] ?? $existing['name']));
    $email=strtolower(trim((string)($patch['email'] ?? $existing['email'])));
    $role=(string)($patch['role'] ?? $visible['role']);
    $areaRaw=array_key_exists('areaId',$patch) ? $patch['areaId'] : (array_key_exists('area_id',$patch) ? $patch['area_id'] : $visible['areaId']);
    $areaId=($areaRaw===null || $areaRaw==='' || $areaRaw===false) ? null : (string)$areaRaw;
    $active=array_key_exists('active',$patch) ? (int)!empty($patch['active']) : (int)$existing['active'];
    $linked=array_key_exists('customerRecordId',$patch) || array_key_exists('customerId',$patch) || array_key_exists('customer_record_id',$patch)
      ? customerRecordFrom($patch) : (string)($visible['customerRecordId'] ?? '');
    if (!$name || !filter_var($email,FILTER_VALIDATE_EMAIL) || !in_array($role,$roles,true)) out(422,['error'=>'Name, valid email and role are required']);
    if ($role==='customer' && $linked==='') out(422,['error'=>'A customer login must include the app customer record id']);
    if ($role!=='customer') $linked=null;
    $q=$pdo->prepare('SELECT id FROM users WHERE LOWER(email)=? AND CAST(id AS CHAR)<>? LIMIT 1');
    $q->execute([$email,(string)$existing['id']]);
    if ($q->fetch()) out(409,['error'=>'Email is already in use']);
    $password=(string)($patch['password'] ?? '');
    $minLength=$role==='customer'?6:8;
    if ($password!=='' && strlen($password)<$minLength) out(422,['error'=>'Password must be at least '.$minLength.' characters']);
    $stored=customerStorage($pdo,$role,$areaId,$linked);
    $rowId=$existing['id'];
    $hash=$password!=='' ? password_hash($password,PASSWORD_DEFAULT) : null;
    try {
      $pdo->beginTransaction();
      if ($hash!==null) {
        if (usersHaveCustomerLink($pdo)) {
          $q=$pdo->prepare('UPDATE users SET name=?,email=?,role=?,area_id=?,active=?,customer_record_id=?,password_hash=? WHERE id=?');
          $q->execute([$name,$email,$stored['role'],$stored['area'],$active,$stored['link'],$hash,$rowId]);
        } else {
          $q=$pdo->prepare('UPDATE users SET name=?,email=?,role=?,area_id=?,active=?,password_hash=? WHERE id=?');
          $q->execute([$name,$email,$stored['role'],$stored['area'],$active,$hash,$rowId]);
        }
      } elseif (usersHaveCustomerLink($pdo)) {
        $q=$pdo->prepare('UPDATE users SET name=?,email=?,role=?,area_id=?,active=?,customer_record_id=? WHERE id=?');
        $q->execute([$name,$email,$stored['role'],$stored['area'],$active,$stored['link'],$rowId]);
      } else {
        $q=$pdo->prepare('UPDATE users SET name=?,email=?,role=?,area_id=?,active=? WHERE id=?');
        $q->execute([$name,$email,$stored['role'],$stored['area'],$active,$rowId]);
      }
      $pdo->commit();
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      if (isDuplicateKey($e)) out(409,['error'=>'Email is already in use']);
      out(500,['error'=>'Could not update the user','detail'=>$e->getMessage()]);
    }
    if ($role==='customer') {
      try { rememberCustomerLogin($pdo,(string)$rowId,$linked); } catch (Throwable $e) {}
    }
    if ($hash!==null) mirrorLoginPassword($pdo,(string)$rowId,$role,$hash);
    out(200,['item'=>['id'=>$rowId,'name'=>$name,'email'=>$email,'role'=>$role,'areaId'=>$role==='customer'?null:$areaId,'customerRecordId'=>$role==='customer'?$linked:null,'active'=>$active]]);
  }
  out(405,['error'=>'Method not allowed']);
}

if ($method==='GET') {
  $q=$pdo->prepare('SELECT record_id,payload FROM app_records WHERE resource=? ORDER BY created_at,record_id'); $q->execute([$resource]);
  $rows=array_map(fn($r)=>json_decode($r['payload'],true),$q->fetchAll());
  if ($resource==='areas') {
    try {
      $fromTable=$pdo->query('SELECT * FROM areas')->fetchAll();
      foreach ($fromTable as $r) {
        $aid=(string)($r['id'] ?? '');
        $aname=strtolower(trim((string)($r['name'] ?? '')));
        $exists=false;
        foreach ($rows as $x) {
          if ($aid!=='' && (string)($x['id'] ?? '')===$aid) { $exists=true; break; }
          if ($aname!=='' && strtolower(trim((string)($x['name'] ?? '')))===$aname) { $exists=true; break; }
        }
        if ($exists) continue;
        $rows[]=['id'=>$aid,'name'=>$r['name']??'','active'=>!empty($r['active'])];
      }
    } catch (Throwable $e) { /* areas table may differ */ }
  }
  // Same area can exist in app_records and the areas table with different ids.
  $uniq=[]; $seenId=[]; $seenName=[];
  foreach ($rows as $r) {
    if (!is_array($r)) continue;
    $rid=(string)($r['id'] ?? ''); $n=strtolower(trim((string)($r['name'] ?? '')));
    if ($rid!=='' && isset($seenId[$rid])) continue;
    if ($n!=='' && isset($seenName[$n])) continue;
    if ($rid!=='') $seenId[$rid]=true;
    if ($n!=='') $seenName[$n]=true;
    $uniq[]=$r;
  }
  $rows=$uniq;
  if ($isCustomer && $resource==='deliveries') $rows=array_values(array_filter($rows,fn($d)=>(string)($d['customerId'] ?? '')===$customerRecordId));
  if ($isCustomer && $resource==='customers') $rows=array_values(array_filter($rows,fn($c)=>(string)($c['id'] ?? '')===$customerRecordId));
  if ($isCustomer && $resource==='bills') $rows=array_values(array_filter($rows,fn($b)=>(string)($b['customerId'] ?? '')===$customerRecordId));
  if ($isCustomer && $resource==='areas') {
    $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='customers' AND record_id=?");
    $q->execute([$customerRecordId]);
    $mine=json_decode((string)($q->fetch()['payload'] ?? 'null'), true);
    $areaId=is_array($mine) ? ($mine['areaId'] ?? null) : null;
    $rows=array_values(array_filter($rows,fn($a)=>($a['id'] ?? null)===$areaId));
  }
  if (!$admin && !$isCustomer && $resource==='deliveries') {
    $skips=skipKeySet($pdo);
    $rows=array_values(array_filter($rows,function($d) use ($user,$skips) {
      if (!sameId($d['boyId'] ?? null,$user['id'])) return false;
      $key=($d['date'] ?? '').'|'.(string)($d['customerId'] ?? '');
      return ($d['status'] ?? '')==='delivered' || empty($skips[$key]);
    }));
  }
  if (!$admin && !$isCustomer && $resource==='customers') {
    $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.date'))=?"); $q->execute([date('Y-m-d')]);
    $assigned=array_flip(array_map(fn($r)=>(json_decode($r['payload'],true)['customerId'] ?? ''),array_filter($q->fetchAll(),fn($r)=>sameId(json_decode($r['payload'],true)['boyId'] ?? null,$user['id']))));
    $rows=array_values(array_filter($rows,fn($c)=>sameId($c['defaultBoyId'] ?? null,$user['id']) || isset($assigned[$c['id'] ?? ''])));
  }
  if (!$admin && !$isCustomer && $resource==='areas') $rows=array_values(array_filter($rows,fn($a)=>($a['id'] ?? null)===($user['areaId'] ?? null)));
  if (!$admin && !$isCustomer && $resource==='leave_requests') $rows=array_values(array_filter($rows,fn($l)=>($l['boyId'] ?? null)===$user['id']));
  if ($id) { foreach($rows as $r) if ((string)($r['id'] ?? '')===$id) out(200,['item'=>$r]); out(404,['error'=>'Record not found']); }
  out(200,['items'=>$rows]);
}
if ($method==='POST' || $method==='PUT' || $method==='PATCH') {
  $record=$input['item'] ?? $input;
  if (!is_array($record)) out(422,['error'=>'A JSON record is required']);
  unset($record['access_token'], $record['token']);
  if ($resource==='customers') unset($record['password'], $record['password_hash'], $record['email']);
  $rid=(string)($id ?? ($record['id'] ?? ''));
  if (!$rid) $rid=$resource.'_'.bin2hex(random_bytes(6));
  $record['id']=$rid;
  if ($resource==='deliveries' && !$admin) {
    if (($record['status'] ?? '')!=='delivered') out(403,['error'=>'Delivery staff can only mark their own assigned deliveries as delivered']);
    $q=$pdo->prepare("SELECT payload FROM app_records WHERE resource='deliveries' AND record_id=?"); $q->execute([$rid]); $old=$q->fetch();
    if (!$old) out(404,['error'=>'Delivery record not found']);
    $prior=json_decode($old['payload'],true) ?: [];
    if (!sameId($prior['boyId'] ?? null, $user['id'])) out(403,['error'=>'This delivery is not assigned to you']);
    $proof=(string)($record['proofUri'] ?? '');
    if ($proof!=='' && preg_match('#^(file:|content:|ph:|blob:|data:|assets-library:)#i', $proof)) out(422,['error'=>'Upload the delivery photo to the server before marking delivered']);
    $record=array_merge($prior,[
      'status'=>'delivered',
      'proofUri'=>$record['proofUri'] ?? ($prior['proofUri'] ?? null),
      'proofPhotoId'=>$record['proofPhotoId'] ?? ($prior['proofPhotoId'] ?? null),
      'proofCreatedAt'=>$record['proofCreatedAt'] ?? ($prior['proofCreatedAt'] ?? null),
      'deliveredAt'=>date(DATE_ATOM),
    ]);
  }
  if (!$admin && $resource==='leave_requests' && $method==='POST') {
    $record['status']='pending'; $record['boyId']=$user['id'];
  }
  $q=$pdo->prepare('INSERT INTO app_records(resource,record_id,payload) VALUES(?,?,?) ON DUPLICATE KEY UPDATE payload=VALUES(payload)');
  $q->execute([$resource,$rid,json_encode($record,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)]);
  if ($resource==='areas') {
    try {
      $pdo->prepare('INSERT INTO areas (id,name,active) VALUES (?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name), active=VALUES(active)')
        ->execute([$rid,(string)($record['name'] ?? ''), !empty($record['active'])?1:0]);
    } catch (Throwable $e) { /* app_records is the source of truth if areas.id type does not match */ }
  }
  out(200,['item'=>$record]);
}
if ($method==='DELETE') {
  if (!$id) out(422,['error'=>'Record ID required']);
  $q=$pdo->prepare('DELETE FROM app_records WHERE resource=? AND record_id=?'); $q->execute([$resource,$id]);
  out($q->rowCount()?200:404,['ok'=>$q->rowCount()>0]);
}
out(405,['error'=>'Method not allowed']);
