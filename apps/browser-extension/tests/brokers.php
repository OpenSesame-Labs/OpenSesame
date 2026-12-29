<?php
ini_set("display_errors", "stderr");
// stdin/stdout test worker. All records live only for one loopback fixture.
require getenv('AUTH_VENDOR').'/autoload.php';

use Illuminate\Auth\Passwords\{DatabaseTokenRepository,PasswordBroker};
use Illuminate\Contracts\Auth\{CanResetPassword,UserProvider,Authenticatable};
use Illuminate\Database\SQLiteConnection;
use Illuminate\Hashing\BcryptHasher;
use SymfonyCasts\Bundle\ResetPassword\Generator\{ResetPasswordRandomGenerator,ResetPasswordTokenGenerator};
use SymfonyCasts\Bundle\ResetPassword\Model\{ResetPasswordRequestInterface as Request,ResetPasswordRequestTrait};
use SymfonyCasts\Bundle\ResetPassword\Persistence\ResetPasswordRequestRepositoryInterface;
use SymfonyCasts\Bundle\ResetPassword\ResetPasswordHelper;
use SymfonyCasts\Bundle\ResetPassword\Util\ResetPasswordCleaner;

const EMAIL = 'person@example.test';
class Member implements CanResetPassword, UserProvider {
    public function __construct(public string $hash) {}
    public function getEmailForPasswordReset(){return EMAIL;}
    public function sendPasswordResetNotification($token){throw new LogicException();}
    public function retrieveByCredentials(array $credentials){return $credentials['email']===EMAIL ? $this : null;}
    public function retrieveById($identifier){throw new LogicException();}
    public function retrieveByToken($identifier,$token){throw new LogicException();}
    public function updateRememberToken(Authenticatable $user,$token){throw new LogicException();}
    public function validateCredentials(Authenticatable $user,array $credentials){throw new LogicException();}
    public function rehashPasswordIfRequired(Authenticatable $user,array $credentials,bool $force=false){throw new LogicException();}
}

class Ticket implements Request {
    use ResetPasswordRequestTrait;
    public function __construct(private object $user, $expiry, $selector, $hash){
        $this->initialize($expiry,$selector,$hash);
    }
    public function getUser(): object {return $this->user;}
    public function selector(): string {return $this->selector;}
}
class Tickets implements ResetPasswordRequestRepositoryInterface {
    private ?Ticket $row=null;
    public function createResetPasswordRequest(object $user,DateTimeInterface $expiresAt,string $selector,string $hashedToken):Request {
        return new Ticket($user,$expiresAt,$selector,$hashedToken);
    }
    public function getUserIdentifier(object $user):string{return EMAIL;}
    public function persistResetPasswordRequest(Request $req):void{$this->row=$req;}
    public function findResetPasswordRequest(string $selector):?Request{
        return $this->row?->selector()===$selector?$this->row:null;
    }
    public function getMostRecentNonExpiredRequestDate(object $user):?DateTimeInterface{
        return $this->row?->getRequestedAt();
    }
    public function removeResetPasswordRequest(Request $req):void{$this->row=null;}
    public function removeExpiredResetPasswordRequests():int{return 0;}
}

function fixture($name,$initial){
    $db=new PDO('sqlite::memory:');
    $secret=bin2hex(random_bytes(32));
    if($name==='delight'){
        $db->exec(file_get_contents(getenv('AUTH_VENDOR').'/delight-im/auth/Database/SQLite.sql'));
        session_save_path(sys_get_temp_dir());
        $auth=new Delight\Auth\Auth($db,'127.0.0.1');
        $auth->register(EMAIL,$initial);
        return function($op,$value=null,$password=null)use($auth){
            if($op==='issue'){
                $auth->forgotPassword(EMAIL,function($selector,$token)use(&$key){$key="$selector.$token";});
                return $key;
            }
            if($op==='login'){
                $auth->login(EMAIL,$value);
                $ok=$auth->isLoggedIn();
                $auth->logOut();
                return $ok;
            }
            [$selector,$token]=explode('.',$value);
            if($op==='valid')return $auth->canResetPassword($selector,$token);
            $auth->resetPassword($selector,$token,$password);
            return true;
        };
    }
    $user=new Member(password_hash($initial,PASSWORD_DEFAULT));
    if($name==='laravel'){
        $db->exec('create table resets(email text primary key, token text, created_at datetime)');
        $repo=new DatabaseTokenRepository(new SQLiteConnection($db),new BcryptHasher(),'resets',$secret);
        $broker=new PasswordBroker($repo,$user);
        return function($op,$value=null,$password=null)use($broker,$user){
            if($op==='issue'){
                $broker->sendResetLink(['email'=>EMAIL],function($user,$token)use(&$key){$key=$token;});
                return $key;
            }
            if($op==='login')return password_verify($value,$user->hash);
            if($op==='valid')return $broker->tokenExists($user,$value);
            $result=$broker->reset(['email'=>EMAIL,'token'=>$value,'password'=>$password],
                function($member,$new){$member->hash=password_hash($new,PASSWORD_DEFAULT);});
            return $result===PasswordBroker::PASSWORD_RESET;
        };
    }
    if($name!=='symfonycasts')throw new LogicException();
    $repo=new Tickets();
    $generator=new ResetPasswordTokenGenerator($secret,new ResetPasswordRandomGenerator());
    $helper=new ResetPasswordHelper($generator,new ResetPasswordCleaner($repo),$repo,3600,60);
    return function($op,$value=null,$password=null)use($helper,$user){
        if($op==='issue')return $helper->generateResetToken($user)->getToken();
        if($op==='login')return password_verify($value,$user->hash);
        try{
            $member=$helper->validateTokenAndFetchUser($value);
        }catch(SymfonyCasts\Bundle\ResetPassword\Exception\InvalidResetPasswordTokenException){
            return false;
        }
        if($op==='valid')return $member===$user;
        $helper->removeResetRequest($value);
        $member->hash=password_hash($password,PASSWORD_DEFAULT);
        return true;
    };
}

while($line=fgets(STDIN)){
    $args=json_decode($line,true,flags:JSON_THROW_ON_ERROR);
    if($args[0]==='init'){
        $exchange=fixture($argv[1],$args[1]);
        $result=true;
    }else $result=$exchange(...$args);
    fwrite(STDOUT,json_encode($result,JSON_THROW_ON_ERROR)."\n");
}
