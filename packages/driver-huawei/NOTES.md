# Huawei EchoLife web UI: what is known

Studied on an EG8145V5 (login page only, no password): firmware strings say `APPVersion 1.1.1.1`, page set dated 2017 / 2009-2020.

## Confirmed by reading the router's own pages and scripts

- `GET /` is the login page. It names the model (`var ProductName = 'EG8145V5'`) and reports the sign-in state in plain variables: `LoginTimes` (wrong tries), `FailStat`, `ModeCheckTimes`, `LockLeftTime` (seconds), `errloginlockNum = 3`, `LockTime = 60`.
- The page contains the one-time token: `function GetRandCnt() { return '<32 hex>'; }`. It changes on every load. `POST /asp/GetRandCount.asp` also returns a token (used by later forms).
- The browser signs in with `POST /login.cgi`, form fields `UserName`, `PassWord` (plain base64 of the password, low byte of each character) and `x.X_HW_Token`, with the cookie `Cookie=body:Language:english:id=-1;path=/`.
- After 3 wrong passwords sign-in is blocked for 60 seconds. The driver therefore never retries a wrong password.
- Without a session every data page answers a 530-byte "Waiting..." page: `top.location.replace('/')`.
- `RndSecurityFormat()` is SHA-256; it is used by forms after sign-in, not by sign-in.

## Not confirmed (written from memory of the firmware family, needs a real sign-in)

- The success answer of `login.cgi` (the driver expects `Set-Cookie: Cookie=sid=<hex>:Language:english:id=1;path=/`).
- `/html/bbsp/common/GetLanUserDevInfo.asp` and the order of the fields of `new USERDevice(...)`: domain, IP, MAC, port, IP type, status, port type, lease time, host name. `SSID1-4` are taken as 2.4 GHz and `SSID5-8` as 5 GHz.
- `/html/ssmp/deviceinfo/deviceinfo.asp` for the firmware version.

Open the *Router* page, press **Build report** and send it: it holds both pages as the router answered them (addresses and names masked).
