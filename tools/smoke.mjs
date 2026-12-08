/**
 * Offline checks for dsh-tabs.
 *
 * This suite deliberately does not start Electron. What it can pin down is the
 * part that has burned this project before: the exact bytes handed to a remote
 * shell, the platform classification, and — most importantly — that the logic
 * copied out of the `dsh-remote-devices` plugin still agrees with the original.
 * A standalone app cannot import from a plugin directory the operator may
 * delete, so the two copies exist; drift between them has to fail loudly here
 * rather than surface later as a mysterious connect failure.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { assertScratch } from './scratch-guard.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)

/**
 * Where to find the plugin this application's remote logic was copied from.
 *
 * It cannot be a fixed relative path. This app has to live **outside**
 * `$DSH_HOME` — Electron will not start from inside it, see the README — and the
 * plugin has to live **inside** it, so the two are never siblings in a working
 * install. `DSH_REMOTE_DEVICES_PLUGIN` names the file explicitly; otherwise a few
 * plausible locations are tried.
 *
 * @returns the path, or undefined when the reference is not on this machine.
 */
function findPlugin() {
	const explicit = process.env.DSH_REMOTE_DEVICES_PLUGIN
	if (explicit !== undefined && existsSync(explicit)) return explicit
	const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
	const candidates = [
		join(ROOT, '..', '..', 'plugins', 'dsh-remote-devices', 'index.js'),
		join(home, 'plugins', 'dsh-remote-devices', 'index.js'),
		join(home, 'apps', 'dsh-tabs', '..', '..', 'plugins', 'dsh-remote-devices', 'index.js')
	]
	return candidates.find((candidate) => existsSync(candidate))
}

const PLUGIN = findPlugin()

/**
 * Keep this suite away from the operator's real device book.
 *
 * One of the checks below writes the book — it exercises `mutate`, which is the
 * serialized read-modify-write, so it has to run against a real file. Left alone,
 * `src/devices.js` points at `$DSH_HOME/dsh-tabs.json`, and running this file
 * directly in a shell that exports `DSH_HOME` would do it to the real devices. So
 * a scratch home is installed **before `devices.js` is first required**, because
 * that module resolves its paths at require time and nothing can change them
 * afterwards.
 *
 * An explicit `DSH_TABS_TEST_HOME` is honoured, and any other `DSH_HOME` is taken
 * at its word — the point is to make the accident impossible, not to police where
 * a scratch directory lives.
 */
function useScratchHome() {
	const target = process.env.DSH_HOME
	const isReal = target !== undefined && (resolve(target) === resolve(join(homedir(), '.dsh')) || resolve(target) === resolve(homedir()))
	if (target !== undefined && target.trim() !== '' && !isReal) return
	const scratch = process.env.DSH_TABS_TEST_HOME ?? join(tmpdir(), 'dsh-tabs-smoke-test')
	assertScratch(scratch, { label: 'DSH_TABS_TEST_HOME', alsoProtect: [ROOT] })
	rmSync(scratch, { recursive: true, force: true })
	mkdirSync(scratch, { recursive: true })
	process.env.DSH_HOME = scratch
	if (isReal) console.log(`refusing to touch the real device book; using ${scratch} instead`)
	return scratch
}

const SCRATCH = useScratchHome()

useScratchHome()

const require = createRequire(import.meta.url)
const remote = require(join(ROOT, 'src', 'remote.js'))
const devices = require(join(ROOT, 'src', 'devices.js'))
const addresses = require(join(ROOT, 'src', 'addresses.js'))
const askpass = require(join(ROOT, 'src', 'askpass.js'))

let failed = 0
let passed = 0
let skipped = 0

/**
 * Run one named check.
 * @param name - the check's description.
 * @param body - the assertions.
 */
async function test(name, body) {
	try {
		await body()
		passed += 1
		console.log(`  ok  ${name}`)
	} catch (error) {
		failed += 1
		console.error(`FAIL  ${name}`)
		console.error(`      ${error instanceof Error ? error.message : String(error)}`)
	}
}

/** The fixture device every builder test starts from. */
const device = { id: 'dev-1', label: 'box-a', transport: 'ssh', host: '10.0.0.2', user: 'deploy', sshPort: 22, directory: '~/work' }

console.log('remote programs')

await test('POSIX: one shell argument, wrapped once', () => {
	const command = remote.remoteCommand(remote.remoteProgram(device, 'posix'), 'posix')
	assert.ok(command.startsWith("bash -lic '"))
	assert.ok(command.endsWith("'"))
	assert.equal(command.split('bash -lic').length, 2)
})

await test('POSIX: the shell is interactive so ~/.bashrc exports survive', () => {
	// DEEPSEEK_API_KEY lived in ~/.bashrc, bash sources that only for INTERACTIVE
	// shells, so a non-interactive launch stripped it and the remote Harness asked
	// for a key the machine already had. PATH fails the same way.
	assert.match(remote.remoteDsh('--version', 'posix'), /^bash -lic '/u)
	assert.match(remote.remoteCommand('true', 'posix'), /^bash -lic /u)
})

await test('POSIX: the server lifetime is bound to stdin EOF, not to signals', () => {
	// A plain `exec dsh web` survived the client being killed outright and left an
	// orphan holding the remote port. Blocking on stdin is deterministic.
	assert.match(remote.posixProgram(device), /cat > \/dev\/null/u)
})

await test('POSIX: the server always asks for an OS-assigned port', () => {
	assert.match(remote.posixProgram(device), /dsh web --no-open --port 0/u)
})

await test('POSIX: a tilde directory expands instead of being quoted literally', () => {
	// `cd '~/x'` does not work: the quotes that make it injection-safe also
	// suppress the expansion, so the path is looked up literally.
	assert.equal(remote.remoteCd('~'), 'cd "$HOME"')
	assert.equal(remote.remoteCd('~/proj'), 'cd "$HOME"/\'proj\'')
	assert.equal(remote.remoteCd('/srv/x'), "cd '/srv/x'")
})

await test('POSIX: an embedded quote cannot escape the quoting', () => {
	assert.equal(remote.shellSingleQuote("a'b"), "'a'\\''b'")
})

console.log('windows remotes')

await test('Windows: the script is encoded past every layer', () => {
	// ssh joins its argv, the remote runs it through cmd.exe, and the script is
	// full of characters cmd would otherwise eat. Base64 has no spaces or quotes.
	const program = remote.remoteProgram(device, 'windows')
	const command = remote.remoteCommand(program, 'windows')
	assert.match(command, /^powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand [A-Za-z0-9+/=]+$/u)
	assert.equal(command.split(' ').length, 7)
	assert.equal(Buffer.from(command.split(' ').pop(), 'base64').toString('utf16le'), program)
})

await test('Windows: the stdin-EOF teardown contract is kept', () => {
	const program = remote.windowsProgram(device)
	assert.match(program, /\[Console\]::In\.ReadToEnd\(\)/u)
	// The whole TREE, not just the process started: the launcher names the
	// interpreter and the script rather than the `.cmd` shim, so what it starts is
	// `node` itself — and `/T` still covers whatever the Harness spawns under it.
	assert.match(program, /taskkill \/PID \$proc\.Id \/T \/F/u)
	// stdout must be INHERITED: a redirect through a temp file would make the
	// readiness line's readability depend on a file-sharing mode.
	assert.doesNotMatch(program, /RedirectStandard/u)
	assert.match(program, /'web','--no-open','--port','0'/u)
})

await test('Windows: a previous launch is reaped before this one starts', () => {
	// **Why this exists.** The stdin contract above only fires when the *connection*
	// ends. Measured on a real Windows remote on 2026-11-25: a Harness started by the
	// tablet's earlier connection was still serving four minutes after the same tablet
	// had reconnected, and DSH gives a Session one writer — so every Session it had
	// open stayed unopenable in the new window (`session/writer-held`, the UI's
	// "当前会话已被占用…"). The launch therefore records what it started, and the next
	// launch kills that record before starting anything.
	const program = remote.windowsProgram(device)
	assert.match(program, /remote-harness\.json/u)
	// The supervisor as well as the Harness: it is the ancestor `taskkill /T` walks,
	// and a supervisor whose connection never ended otherwise waits on stdin for ever.
	assert.match(program, /\{ sup = \$PID; pid = \$proc\.Id/u)
	assert.match(program, /launch reaped harness=/u)
	assert.match(program, /launch reaped supervisor=/u)
	// A pid is not evidence on its own. Each one is killed only while it still carries
	// the identity this launcher gave it, so a recycled pid cannot take an unrelated
	// process — or an operator's own `dsh web` — with it.
	assert.match(program, /\$hp\.CommandLine\.Contains\(' web --no-open --port 0'\)/u)
	assert.match(program, /\$sp\.CommandLine\.Contains\('-EncodedCommand'\)/u)
	// The record is removed when this launch's own teardown runs, so a clean quit never
	// leaves the next launch something to kill.
	assert.match(program, /\$mine\.sup -eq \$PID/u)
	// **Order is part of the contract.** The reap has to run before the new Harness
	// exists, or it would be reaping the launch it is part of; the record has to be
	// written after the process exists but before anything else can fail, or a failed
	// launch leaves a Harness nothing can name.
	const reap = program.indexOf('launch reaped harness=')
	const start = program.indexOf('$proc = Start-Process')
	const record = program.indexOf('sup = $PID')
	assert.ok(reap > -1 && reap < start, 'the reap has to run before the new Harness starts')
	assert.ok(record > start, 'the record has to name the process that now exists')
	assert.ok(program.indexOf('$mine.sup -eq $PID') > start, 'the record is cleaned by this launch\'s own teardown')
})

await test('Windows: a shim with no bin.js is refused by name, not launched', () => {
	// The launcher starts the interpreter on `bin.js`, never the `.cmd` shim, so a
	// missing `bin.js` has no fallback that works: naming the shim would
	// reintroduce the failure the resolution exists to avoid, and naming no script
	// at all runs `node web --no-open --port 0`, which exits on
	// `Cannot find module …\web` and blames an argument rather than the install.
	const program = remote.windowsProgram(device)
	assert.doesNotMatch(program, /\{ \$binJs = \$dsh \}/u)
	assert.match(program, /\$argv = @\(\$binJs\)/u)
	// The walk, not `Get-Command` alone: measured with a pnpm-style shim first on PATH,
	// the old code chose it and refused while a launchable dsh sat behind it.
	assert.match(program, /\$candidates = @\(\$dsh\)/u)
	assert.match(program, /foreach \(\$candidate in \$candidates\)/u)
	assert.match(program, /no launchable dsh on this Windows host/u)
	// And the other silence: `$node` left at its sentinel is a launch of a program
	// called FALLBACK, which is a command-not-found wearing a launch's clothes.
	assert.match(program, /no node\.exe on this Windows host/u)
})

await test('Windows: dsh is found without nvm or a login shell', () => {
	const program = remote.windowsProgram(device)
	assert.match(program, /Get-Command dsh/u)
	assert.match(program, /\$env:APPDATA\\npm\\dsh\.cmd/u)
	assert.match(program, /exit 127/u)
})

await test('Windows: a tilde directory is translated, not passed to Set-Location', () => {
	const program = remote.windowsProgram(device)
	assert.match(program, /\$dir = '~\/work'/u)
	assert.match(program, /Join-Path \$env:USERPROFILE/u)
})

await test('Windows: no statement boundary lands inside the tilde if/elseif chain', () => {
	// **This is the check that would have caught a real bug, on a real host.**
	//
	// The program's statements are joined with `'; '`, and the tilde translation was
	// written as three of them — so the emitted text contained `… { … }; elseif (…) { … }`.
	// PowerShell ends the statement at that semicolon and then reads `elseif` as a
	// *command name*:
	//
	//   elseif : The term 'elseif' is not recognized as the name of a cmdlet,
	//   function, script file, or operable program.
	//
	// Measured against box-b, from the far side's own stderr, after a device
	// configured `~/AppData` silently failed to change directory. Nothing offline
	// noticed for as long as the branch existed, because every check looked for
	// fragments like `Join-Path $env:USERPROFILE` — which were present and correct in
	// a program that could not run.
	//
	// So this asserts the *join*, not the content: no `}` may be followed by a
	// semicolon and a PowerShell keyword, whatever the chain looks like later.
	const withDirectory = remote.windowsProgram({ ...device, directory: '~/work' })
	for (const keyword of ['elseif', 'else', 'catch', 'finally']) {
		assert.doesNotMatch(
			withDirectory,
			new RegExp(`\\}\\s*;\\s*${keyword}\\b`, 'u'),
			`a statement boundary splits a ${keyword} off from its block, which PowerShell reads as a command name`
		)
	}
	// And the chain is really there, so the negative check above cannot pass by the
	// translation having been deleted.
	assert.match(withDirectory, /if \(\$dir -eq '~'\) \{ \$dir = \$env:USERPROFILE \} elseif \(/u)
})

console.log('persistent hosts')

await test('POSIX: the host is detached, so the connection no longer owns it', () => {
	// The ordinary launch's teardown is `cat > /dev/null`: it is the contract that
	// kills the Harness when the connection ends, and this program must not carry it.
	// `nohup` execs, so `$!` is the Harness's own pid rather than a wrapper's, and
	// `</dev/null` keeps the ssh session's pipe out of the Harness's lifetime.
	const program = remote.persistentEnsureProgram(device, 'posix')
	assert.match(program, /nohup dsh web --no-open --port 0 >>"\$log" 2>&1 <\/dev\/null & pid=\$!/u)
	assert.doesNotMatch(program, /cat > \/dev\/null/u, 'the persistent launch still carries the connection-lifetime contract')
})

await test('POSIX: the record lives inside the DSH home, next to the Sessions it leases', () => {
	const program = remote.persistentEnsureProgram(device, 'posix')
	assert.match(program, /home="\$\{DSH_HOME:-\$HOME\/\.dsh\}"/u)
	assert.match(program, /hd="\$home\/dsh-tabs"/u)
	assert.match(program, new RegExp(remote.HOST_RECORD_FILE.replaceAll('.', '\\.'), 'u'))
	assert.match(program, new RegExp(remote.HOST_LOG_FILE.replaceAll('.', '\\.'), 'u'))
})

await test('POSIX: adopting checks three independent facts and rebuilds the URL', () => {
	// A pid is recycled and a port can belong to something else, so neither alone is
	// evidence. The URL comes out of the record, which is why adoption needs no log.
	const program = remote.persistentEnsureProgram(device, 'posix')
	assert.match(program, /kill -0 "\$pid"/u)
	assert.match(program, /ps -p "\$pid" -o command=/u)
	assert.match(program, /\/dev\/tcp\/127\.0\.0\.1\/"\$port"/u)
	assert.match(program, /echo "dsh web: http:\/\/127\.0\.0\.1:\$port\/\?token=\$token"/u)
	// Adoption must never kill what it could not adopt; only the stop program does.
	assert.doesNotMatch(program, /kill "\$pid"/u)
})

await test('persistent: one ensure at a time per home, and the loser is told why', () => {
	// Two connections that both see "no host" would both start one, and two Harnesses
	// over one home is the `session/writer-held` state this whole branch exists to
	// avoid.
	for (const platform of ['posix', 'windows']) {
		const program = remote.persistentEnsureProgram(device, platform)
		assert.match(program, /ensure\.lock/u, `${platform} has no lock`)
		assert.match(program, /another connection is starting this host/u, `${platform} does not say why it gave up`)
	}
})

await test('Windows: the host is created outside the ssh session', () => {
	// The measured decision: a `Start-Process` inside the session is a child of
	// sshd's PowerShell, and whether the session teardown reaches it was never
	// measured. `Win32_Process.Create` gives it a `WmiPrvSE.exe` parent instead.
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, /Invoke-CimMethod -ClassName Win32_Process -MethodName Create/u)
	assert.match(program, /CurrentDirectory = \(Get-Location\)\.Path/u)
	assert.doesNotMatch(program, /Start-Process/u)
})

await test('Windows: the launcher is a file, because the inline command line is parsed wrong', () => {
	// Measured: `cmd /c ""set "X=…" && …""` reports `'"set "PROBE_INLINE' is not
	// recognized`. A generated `.cmd` has no nested quoting at all.
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, new RegExp(remote.HOST_LAUNCHER_FILE.replaceAll('.', '\\.'), 'u'))
	assert.match(program, /Set-Content -LiteralPath \$launcher -Value \$lines -Encoding ASCII/u)
	assert.match(program, /cmd\.exe \/c "/u)
})

await test('Windows: the launcher carries the ssh marker the WMI hop drops', () => {
	// DSH reads `SSH_CONNECTION`/`SSH_TTY` from the environment it inherited to decide
	// whether it may open a window of its own. A process created by
	// `Win32_Process.Create` inherits the provider's environment, so without this the
	// marker is gone, a Windows host mounts the *native* folder picker, and that
	// dialog is created on session 0 where nobody can see it — `add workspace` then
	// waits for ever (measured 2026-12-07 on a device reached over ssh).
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, /if \(\$env:SSH_CONNECTION\) \{ \$lines \+= \('set "SSH_CONNECTION='/u)
	assert.match(program, /if \(\$env:SSH_TTY\) \{ \$lines \+= \('set "SSH_TTY='/u)
	// It has to reach the `.cmd` before the line that starts the Harness: the child
	// that reads it starts on the next line of the same file.
	const marker = program.indexOf('set "SSH_CONNECTION=')
	const launch = program.indexOf('web --no-open --port 0 > "')
	assert.ok(marker > 0 && launch > marker, 'the ssh marker is not written before the launch')
	// A POSIX host keeps this environment through `nohup`, so it needs nothing; a
	// marker added there would be a claim the platform does not make.
	assert.doesNotMatch(remote.persistentEnsureProgram(device, 'posix'), /SSH_CONNECTION|SSH_TTY/u)
})

await test('Windows: a host in another session is adopted, because its command line is unknown rather than foreign', () => {
	// Measured 2026-12-03: an ssh-started host runs in session 0 under the account's
	// elevated token, so a non-elevated `Win32_Process` query returns no
	// `CommandLine` for it. The old rule read that as "not a Harness", deleted the
	// live record, and then failed to truncate the log the host held open — the
	// connect died with CLIXML. The two facts a pid cannot fake are still required.
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, /\$named = -not \[string\]::IsNullOrEmpty\(\$live\.CommandLine\)/u)
	assert.match(program, /\(-not \$named -or \$live\.CommandLine\.Contains\(' web '\)\)/u)
	assert.match(program, /\$live\.Name -eq 'node\.exe'/u)
	assert.match(program, /\$listening/u)
})

await test('Windows: the record survives until the log can be reset', () => {
	// The record is the only handle on a host, so removing it before a start is
	// proven possible is how a live host became unreachable in the first place.
	const program = remote.persistentEnsureProgram(device, 'windows')
	const reset = program.indexOf("Set-Content -LiteralPath $log -Value '' -Encoding ASCII -ErrorAction Stop")
	const removed = program.indexOf('Remove-Item -LiteralPath $rec -Force -ErrorAction SilentlyContinue')
	assert.ok(reset > 0, 'the log is never reset before a start')
	assert.ok(removed > reset, 'the record is still removed before the log is known to be free')
	assert.match(program, /host\.log is held open/u, 'a locked log is not reported as a sentence')
})

await test('Windows: a lost record is rebuilt from the log, the listening process and the token', () => {
	// The state 2026-12-03 left behind: record gone, host alive, log held open. The
	// readiness line names the port and token, the socket names the pid, and the
	// token has to answer before the record is written back.
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, /Get-NetTCPConnection -State Listen -LocalPort/u)
	assert.match(program, /\[Net\.HttpWebRequest\]::Create/u)
	// The probe must not follow the token's redirect: `HttpWebRequest` keeps no
	// cookie jar by default, so the followed request would be the 401 this check is
	// looking for and every recovery would fail (measured on a live host).
	assert.match(program, /\$probe\.AllowAutoRedirect = \$false/u)
	assert.match(program, /\$answered = \[int\]\$answer\.StatusCode -lt 400/u)
	assert.match(program, /HOST adopted pid=/u)
})

await test('Windows: a failed start reaps the host it created', () => {
	// A host created by WMI has no parent to reap it. An ensure that times out or
	// fails after the create must not leave an unrecorded host behind: that is the
	// exact state the recovery above has to repair.
	const program = remote.persistentEnsureProgram(device, 'windows')
	assert.match(program, /taskkill \/PID \(\[int\]\$created\.ProcessId\) \/T \/F/u)
	assert.match(program, /throw 'the Harness did not announce a URL within 60s'/u)
})

await test('both platforms print the readiness line last, in the line an existing reader parses', () => {
	for (const platform of ['posix', 'windows']) {
		const program = remote.persistentEnsureProgram(device, platform)
		const readyAt = program.lastIndexOf('dsh web: ')
		const hostAt = Math.max(program.indexOf('HOST adopted'), program.indexOf('HOST started'))
		assert.ok(hostAt > 0, `${platform} never prints a HOST line`)
		assert.ok(readyAt > hostAt, `${platform} prints readiness before the HOST line`)
	}
	// And that printed line is the one the client already parses.
	const printed = 'dsh web: http://127.0.0.1:1/?token=t'
	assert.equal(remote.readyUrl(`${printed}\n`), 'http://127.0.0.1:1/?token=t')
	// **The lock has to be released before the line the client waits for.** The
	// client stops the ensure as soon as the URL is in hand, so a release that only
	// ran in `finally`/`trap` was skipped on every success and the next connect saw a
	// fresh lock and failed (measured 2026-12-03).
	for (const platform of ['posix', 'windows']) {
		const program = remote.persistentEnsureProgram(device, platform)
		const urls = platform === 'posix'
			? [...program.matchAll(/echo "dsh web: /gu)].map((match) => match.index)
			: [...program.matchAll(/Write-Output \('dsh web: /gu)].map((match) => match.index)
		const locks = platform === 'posix'
			? [...program.matchAll(/rmdir "\$lock" 2>\/dev\/null/gu)].map((match) => match.index)
			: [...program.matchAll(/Remove-Item -LiteralPath \$lock /gu)].map((match) => match.index)
		const hosts = [...program.matchAll(/HOST (?:adopted|started) /gu)].map((match) => match.index)
		assert.ok(urls.length > 0, `${platform} prints no readiness line`)
		for (const url of urls) {
			const host = hosts.filter((index) => index < url).pop()
			const lock = locks.filter((index) => index < url).pop()
			assert.ok(host !== undefined, `${platform} prints readiness without a HOST line`)
			assert.ok(lock !== undefined && lock > host, `${platform} prints readiness before releasing the lock`)
		}
	}
})

await test('stopping checks identity, so a recycled pid is not killed', () => {
	// A persistent host is somebody's running work: the stop program is the only
	// thing that kills one, and only after the same identity check adoption uses.
	const posix = remote.persistentStopProgram({}, 'posix')
	assert.match(posix, /ps -p "\$pid" -o command=/u)
	assert.match(posix, /HOST none/u)
	const windows = remote.persistentStopProgram({}, 'windows')
	assert.match(windows, /\$live\.CommandLine\.Contains\(' web '\)/u)
	assert.match(windows, /HOST none/u)
	// And a kill that is refused keeps the record and says so, rather than removing
	// the only handle on a process that is still running (2026-12-03).
	assert.match(windows, /HOST error could not stop pid=/u)
	const killed = windows.indexOf('& taskkill /PID')
	const removed = windows.lastIndexOf('Remove-Item -LiteralPath $rec')
	assert.ok(killed > 0, 'the stop program never kills anything')
	assert.ok(removed > killed, 'the record is removed before the kill is known to have worked')
})

console.log('platform classification')

await test('a POSIX host is recognised by uname', () => {
	for (const name of ['Linux', 'Darwin', 'FreeBSD', 'linux\n']) {
		assert.equal(remote.classifyPlatform(0, name).platform, 'posix', name)
	}
})

await test('a Windows host is whatever uname did not answer', () => {
	// cmd.exe and PowerShell both fail `uname -s` and put nothing on stdout.
	assert.equal(remote.classifyPlatform(1, '').platform, 'windows')
	assert.equal(remote.classifyPlatform(9009, '').platform, 'windows')
})

await test('only ssh\'s own exit code means the connection failed', () => {
	// 255 must not be mistaken for a platform: an unreachable host has to fail
	// once, with the ssh error, instead of twice under a platform guess.
	assert.equal(remote.classifyPlatform(255, '').error, true)
	assert.equal(remote.classifyPlatform(255, 'Linux').error, true)
})

await test('the readiness URL is split into a port and a token', () => {
	const parsed = remote.parseReadyUrl('http://127.0.0.1:55359/?token=abc123')
	assert.equal(parsed.port, 55359)
	assert.equal(parsed.token, 'abc123')
})

console.log('ssh options')

await test('BatchMode forbids the password prompt a GUI cannot answer', () => {
	const options = remote.sshOptions(device)
	const at = options.indexOf('BatchMode=yes')
	assert.ok(at > -1)
	assert.equal(options[at - 1], '-o')
})

await test('the ssh port is carried, and defaults to 22', () => {
	assert.ok(remote.sshOptions(device).includes('22'))
	assert.ok(remote.sshOptions({ ...device, sshPort: 2222 }).includes('2222'))
	assert.ok(remote.sshOptions({ ...device, sshPort: undefined }).includes('22'))
})

console.log('password auth')

await test('a password device gets an option block that can actually authenticate', () => {
	const options = remote.sshPasswordOptions(device)
	// The whole reason the key block exists. Keeping it here would forbid the very
	// prompt the askpass helper answers.
	assert.equal(options.includes('BatchMode=yes'), false, 'BatchMode=yes still forbids the password prompt')
	const at = options.indexOf('BatchMode=no')
	assert.equal(options[at - 1], '-o')
	// A PAM-only host offers nothing but keyboard-interactive, and a client that lists
	// only `password` is refused with a perfectly good password.
	assert.ok(options.includes('PreferredAuthentications=password,keyboard-interactive'), 'keyboard-interactive is missing')
	assert.ok(options.includes('PubkeyAuthentication=no'), 'a key would still be offered first')
	assert.ok(options.includes('NumberOfPasswordPrompts=1'), 'a refused password would be replayed')
	// The host-key policy belongs to the application, not to the account: both blocks
	// must carry the strict form.
	assert.ok(options.includes('StrictHostKeyChecking=accept-new'), 'the password block lost the host-key policy')
	assert.equal(remote.sshPasswordOptions({ ...device, sshPort: 2222 }).includes('2222'), true)
})

await test('the device record picks the block, and the key block stands still', () => {
	assert.deepEqual(remote.sshOptionsFor(device), remote.sshOptions(device))
	assert.deepEqual(remote.sshOptionsFor({ ...device, auth: 'password' }), remote.sshPasswordOptions(device))
	// Every book written before the field existed has no `auth`, and keeps the exact
	// argv it had. This is the check that the default did not move.
	assert.equal(remote.sshOptionsFor({ ...device, auth: undefined }).includes('BatchMode=yes'), true)
})

await test('the askpass helper hands back the password byte for byte', () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-tabs-askpass-'))
	try {
		// Deliberately nasty: cmd metacharacters and non-ASCII, both of which
		// `echo %VAR%` and a console-encoded PowerShell write would corrupt.
		const password = 'p@ss&word|with<special>^chars-密码'
		const env = askpass.envFor(password, dir)
		assert.equal(env.SSH_ASKPASS_REQUIRE, 'force')
		assert.equal(env[askpass.PASSWORD_VARIABLE], password)
		// The argv has no room for it, which is the difference from `sshpass -p`.
		assert.equal(remote.sshPasswordOptions(device).join(' ').includes(password), false)
		const run =
			process.platform === 'win32'
				? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${env.SSH_ASKPASS}"`], {
						env: { ...process.env, ...env },
						encoding: 'utf8',
						// cmd receives the quoted path exactly as written; without this Node
						// escapes the quotes and cmd tries to run a file whose name starts
						// with a backslash-quote.
						windowsVerbatimArguments: true
					})
				: spawnSync(env.SSH_ASKPASS, [], { env: { ...process.env, ...env }, encoding: 'utf8' })
		assert.equal(run.status, 0, `the helper failed: ${String(run.stderr)}`)
		assert.equal(run.stdout, `${password}\n`, 'the helper did not reproduce the password')
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

await test('a password is required, and only a refused login forgets it', () => {
	assert.throws(() => askpass.envFor('', tmpdir()), /non-empty/u)
	assert.equal(askpass.isAuthFailure('Permission denied (password).'), true)
	assert.equal(askpass.isAuthFailure('Permission denied (keyboard-interactive).'), true)
	assert.equal(askpass.isAuthFailure("Auth fail for methods 'publickey,password'"), true)
	// A network failure or a changed host key must leave the password in memory.
	assert.equal(askpass.isAuthFailure('Host key verification failed.'), false)
	assert.equal(askpass.isAuthFailure('ssh: connect to host x port 22: Connection timed out'), false)
})

await test('a password connect without a password is refused before anything is spawned', async () => {
	const connect = require(join(ROOT, 'src', 'connect.js'))
	const pass = { id: 'p', label: 'p', transport: 'ssh', host: 'h', user: 'u', sshPort: 22, auth: 'password' }
	await assert.rejects(connect.connectRemote(pass, {}), /authenticates with a password/u)
	await assert.rejects(connect.stopHost(pass, 'posix', {}), /authenticates with a password/u)
})

await test('every ssh client in the connect path carries the environment its device asks for', () => {
	const source = readFileSync(join(ROOT, 'src', 'connect.js'), 'utf8')
	// One spawn of ssh, inside `spawnSsh`. A second call site is a second place that
	// can forget the askpass environment, which is a password device failing with
	// `Permission denied` for a password that was fine.
	const spawns = source.match(/spawn\(ssh,/gu) ?? []
	assert.equal(spawns.length, 1, `ssh is spawned in ${String(spawns.length)} places; only spawnSsh may`)
	assert.match(source, /spawnSsh\(/u)
})

console.log('local tab')

await test('the local Harness launches the way that actually works per platform', () => {
	// POSIX reuses the remote program, so the local tab gets the same stdin-EOF
	// teardown a remote tab has.
	const posix = remote.localDshArgv('linux')
	assert.equal(posix[0], 'bash')
	assert.equal(posix[1], '-lic')
	assert.equal(posix[2], remote.posixProgram({}))

	// Windows does NOT, and that is measured rather than preferred. Wrapping it in
	// the same PowerShell program is the obvious symmetry and it is wrong:
	// `Start-Process -NoNewWindow` gives the server no usable stdout when
	// PowerShell was itself spawned with pipes — measured, no output at all for
	// 30 s — while `cmd /c` announces its URL in 1.5 s.
	const win = remote.localDshArgv('win32')
	assert.match(win[0], /cmd\.exe$/u)
	assert.equal(win[1], '/c')
	assert.equal(win[2], 'dsh web --no-open --port 0')
})

await test('the local Harness is reaped by a tree kill, not by its own shell', () => {
	// Since the Windows local tab has no stdin contract, something else has to walk
	// the tree: it is `cmd.exe` → `dsh.cmd` → `node`, and killing one leaves two.
	const source = readFileSync(join(ROOT, 'src', 'connect.js'), 'utf8')
	assert.match(source, /function stopLocal\(child\)/u)
	// Synchronous: an async taskkill is a child of the quitting application and dies
	// with it before it has done anything — which is how it leaked the first time.
	assert.match(source, /spawnSync\('taskkill', \['\/PID', String\(child\.pid\), '\/T', '\/F'\]/u)
	// And the application must not rely on the shell's own `finally`: a terminated
	// application takes the shell down before that block runs.
	assert.match(source, /if \(process\.platform === 'win32'\)/u)
	// **The Windows kill runs before stdin is closed.** `taskkill /T` walks a live
	// pid's children; closing stdin is what asks the shell to exit, and a shell that
	// has already exited has no child list left to walk. This is the leak the
	// README's "the kill has a window" measured, and this ordering is its fix.
	const body = source.slice(source.indexOf('function stopLocal'))
	assert.ok(
		body.indexOf("spawnSync('taskkill'") < body.indexOf('stdin?.end()'),
		'the Windows tree kill must run before stdin is closed'
	)
})
console.log('device book')

await test('a device is rebuilt from a whitelist', () => {
	const normalized = devices.normalize({ host: 'h', user: 'u', evil: 'x' })
	assert.equal(normalized.host, 'h')
	assert.equal(normalized.user, 'u')
	assert.equal(normalized.sshPort, 22)
	assert.equal('evil' in normalized, false)
})

await test('the detected platform survives an edit', () => {
	// The record is rebuilt rather than merged, so dropping this field would
	// silently re-probe the far side on the next connect.
	const normalized = devices.normalize({ id: 'd', host: 'h', user: 'u' }, { platform: 'windows' })
	assert.equal(normalized.platform, 'windows')
})

await test('an explicit platform wins over the cached one', () => {
	assert.equal(devices.normalize({ id: 'd', host: 'h', user: 'u', platform: 'posix' }, { platform: 'windows' }).platform, 'posix')
})

await test('an empty directory is not stored', () => {
	assert.equal('directory' in devices.normalize({ host: 'h', user: 'u', directory: '' }), false)
})

console.log('device addresses')

const tailscale = ['100', '64', '0', '1'].join('.')
const lanB = ['192', '168', '0', '12'].join('.')

await test('only local ranges count as LAN, and the overlay path does not', () => {
	assert.equal(addresses.isLan('10.0.0.2'), true)
	assert.equal(addresses.isLan(['172', '16', '0', '1'].join('.')), true)
	assert.equal(addresses.isLan(lanB), true)
	assert.equal(addresses.isLan(['fc00', '::1'].join(':')), true)
	assert.equal(addresses.isLan(tailscale), false)
	assert.equal(addresses.isLan('127.0.0.1'), false)
	assert.equal(addresses.isLan('box.example.net'), false)
})

await test('the book names each address once, primary first', () => {
	const list = addresses.candidates({
		host: '10.0.0.2',
		addresses: [{ host: tailscale, label: 'Tailscale' }, { host: '10.0.0.2' }, { host: '' }]
	})
	assert.deepEqual(list, [
		{ host: '10.0.0.2', label: undefined },
		{ host: tailscale, label: 'Tailscale' }
	])
})

await test('automatic selection prefers a reachable LAN address over the overlay', async () => {
	const seen = []
	const lines = []
	const result = await addresses.resolve(
		{ host: tailscale, addresses: [{ host: '10.0.0.2', label: 'LAN' }], addressChoice: 'auto', sshPort: 2222 },
		{
			probe: (host, port) => {
				seen.push([host, port])
				return host === '10.0.0.2'
			},
			onLine: (line) => lines.push(line)
		}
	)
	assert.equal(result.host, '10.0.0.2')
	assert.equal(result.device.host, '10.0.0.2')
	assert.equal(result.unreachable, false)
	assert.equal(seen.length, 2)
	assert.ok(seen.every(([, port]) => port === 2222))
	assert.match(lines.join('\n'), /LAN/u)
})

await test('automatic selection says what it tried when nothing answered', async () => {
	const lines = []
	const result = await addresses.resolve(
		{ host: tailscale, addresses: [{ host: '10.0.0.2' }], addressChoice: 'auto' },
		{ probe: () => false, onLine: (line) => lines.push(line) }
	)
	assert.equal(result.host, tailscale)
	assert.equal(result.unreachable, true)
	assert.deepEqual(result.tried.map((entry) => entry.host), ['10.0.0.2', tailscale])
	assert.match(lines.join('\n'), /none of the addresses answered/u)
})

await test('a saved choice is honoured without probing', async () => {
	const result = await addresses.resolve(
		{ host: '10.0.0.2', addresses: [{ host: tailscale }], addressChoice: tailscale },
		{ probe: () => { throw new Error('a manual choice must not be probed') } }
	)
	assert.equal(result.host, tailscale)
	assert.equal(result.automatic, false)
})

await test('a single address needs no probe at all', async () => {
	const result = await addresses.resolve(
		{ host: '10.0.0.2', addressChoice: 'auto' },
		{ probe: () => { throw new Error('there is no choice to make') } }
	)
	assert.equal(result.host, '10.0.0.2')
	assert.equal(result.tried.length, 0)
})

await test('addresses and the saved choice survive a book edit', () => {
	const normalized = devices.normalize({
		id: 'd', host: '10.0.0.2', user: 'u',
		addresses: [{ host: tailscale, label: 'Tailscale' }, { host: '10.0.0.2' }],
		addressChoice: tailscale
	})
	assert.deepEqual(normalized.addresses, [{ host: tailscale, label: 'Tailscale' }])
	assert.equal(normalized.addressChoice, tailscale)
	const plain = devices.normalize({ id: 'd', host: 'h', user: 'u' })
	assert.equal(plain.addressChoice, 'auto')
	assert.equal('addresses' in plain, false)
	assert.deepEqual(devices.normalize({ id: 'd', host: 'h', user: 'u', addresses: [{ host: 'other' }] }).addresses, [{ host: 'other' }])
	// A choice whose address was removed cannot leave the device pointing at it.
	assert.equal(devices.normalize({ id: 'd', host: 'h', user: 'u', addressChoice: 'gone' }).addressChoice, 'auto')
})

console.log('agreement with the plugin')

/**
 * Pull one function's source out of a module's text.
 *
 * Both files are written with `function name(...)` and a closing brace in column
 * zero, so the next such line ends the body. Parsing is not needed for a structural
 * equality check.
 *
 * `export ` in front is stripped, because the plugin exports the same builders this
 * application keeps private, and an exported copy is not a different builder.
 *
 * @param source - the module text.
 * @param name - the function name.
 * @returns the normalized body, or undefined when absent.
 */
function extract(source, name) {
	const start = source.indexOf(`function ${name}(`)
	if (start === -1) return undefined
	const end = source.indexOf('\n}\n', start)
	if (end === -1) return undefined
	return source
		.slice(start, end + 2)
		.replace(/^\s*export\s+/u, '')
		.replace(/\s+/gu, ' ')
		.trim()
}

await test('every copied builder is byte-identical to the plugin\'s', () => {
	// The plugin is the original; this app carries a copy so it stays
	// self-contained. Nothing else keeps the two honest, so this does.
	if (PLUGIN === undefined) {
		// Not a silent pass. Losing this check is losing the only thing that
		// notices the copy drifting, so say so where it can be seen.
		skipped += 1
		console.log('  SKIP the reference plugin is not on this machine; set DSH_REMOTE_DEVICES_PLUGIN to check the copy')
		return
	}
	const plugin = readFileSync(PLUGIN, 'utf8')
	const mine = readFileSync(join(ROOT, 'src', 'remote.js'), 'utf8')
	const shared = [
		'readyUrl',
		'shellSingleQuote',
		'resolvePreamble',
		'remoteCd',
		'posixProgram',
		'windowsLiteral',
		'windowsResolve',
		'windowsProgram',
		'windowsCommand',
		'remoteCommand',
		'remoteProgram',
		'remoteDsh',
		'sshOptions'
	]
	for (const name of shared) {
		const original = extract(plugin, name)
		assert.ok(original !== undefined, `${name} is missing from the plugin`)
		assert.equal(extract(mine, name), original, `${name} has drifted from the plugin`)
	}
})

await test('the platform rule in this copy is the one the plugin actually applies', () => {
	// **`platform` is the one shared rule with no copied function to compare, and it
	// was therefore the one shared rule nothing watched.** The plugin used to inline it
	// inside `detectPlatform` — the POSIX name match and the `exitCode === 255` failure
	// test — and that body cannot be compared, because the rest of it is
	// `ctx.subprocess` calls this application does not have. A change to the regex or to
	// the 255 regenerated nothing and failed nothing: the thirteen byte-identical
	// builders above do not reach it, and the contract is generated from *this* copy, so
	// it would have re-pinned the drift as if it were the protocol.
	//
	// **The plugin has since given the rule a name**, `classifyRemotePlatform(stdout)`,
	// which makes it comparable after all — and it is compared here in both halves: the
	// name match itself, byte for byte, and the `255` test that stayed behind in
	// `detectPlatform` because it is about an exit code rather than about output.
	if (PLUGIN === undefined) {
		skipped += 1
		console.log('  SKIP the reference plugin is not on this machine; the platform rule is pinned to this copy only')
		return
	}
	const plugin = readFileSync(PLUGIN, 'utf8')
	const mine = readFileSync(join(ROOT, 'src', 'remote.js'), 'utf8')
	const original = extract(plugin, 'classifyRemotePlatform')
	if (original === undefined) {
		// The older shape: the rule inlined in `detectPlatform`, where only its literal
		// can be reached. Said out loud rather than passed over, because a narrowed
		// check that reports nothing is the failure this whole block exists for.
		skipped += 1
		console.log('  SKIP the plugin inlines the platform rule; nothing compares it, and `platform.*` is pinned to this copy only')
		return
	}
	// **The comparison is the rule, not the function that wraps it.** The plugin's
	// classifier takes stdout alone — its caller tests the exit code first — while this
	// copy takes both and answers the failure itself, so the two function bodies cannot
	// be equal and should not be. What must be identical is the decision they make
	// about a host's output, and that is one expression:
	//
	//     <literal>.test(String(stdout ?? '').trim()) ? 'posix' : 'windows'
	//
	// The literal is the half a change would quietly break, and it is compared as
	// source text from each side rather than derived from one of them, so a change to
	// *either* file fails here.
	const rule = /(\/[^/\n]+\/[a-z]*)\.test\(String\(stdout[^)]*\)\.trim\(\)\) \? 'posix' : 'windows'/u
	const pluginRule = rule.exec(original)
	const mineRule = rule.exec(extract(mine, 'classifyPlatform'))
	assert.ok(pluginRule !== null, `the plugin's classifier no longer states its rule in a form this check can read: ${original}`)
	assert.ok(mineRule !== null, 'classifyPlatform no longer states its rule in a form this check can read')
	assert.equal(
		mineRule[1],
		pluginRule[1],
		`the plugin classifies with ${pluginRule[1]} and this copy with ${mineRule[1]}`
	)
	// Guards on the guard: two matchers agreeing on a literal neither of them has
	// actually run is what a broken pattern looks like, so the literal is checked
	// against the live function as well — rebuilt from its own source and flags.
	const [, literal, flags] = /^(\/[^/\n]+\/)([a-z]*)$/u.exec(pluginRule[1]) ?? []
	assert.ok(literal !== undefined, `the captured rule is not a regular expression literal: ${pluginRule[1]}`)
	assert.ok(
		new RegExp(literal.slice(1, -1), flags).test('Linux'),
		`${pluginRule[1]} does not match a POSIX host name`
	)
	assert.equal(remote.classifyPlatform(0, 'Linux\n').platform, 'posix')
	assert.equal(remote.classifyPlatform(1, '').platform, 'windows')
	// The failure code: ssh's own 255 must keep meaning "the connection failed" rather
	// than becoming a platform guess, on both sides.
	assert.match(plugin, /if \(outcome\.exitCode === 255\)/u, 'the plugin no longer treats 255 as its own failure')
	assert.match(mine, /if \(exitCode === 255\) return \{ error: true \}/u, 'classifyPlatform no longer treats 255 as a failure')
	// And the rule at the values the contract's own check uses, so a comparison that
	// somehow matched nothing cannot pass on its own.
	assert.equal(remote.classifyPlatform(255, '').error, true)
})

await test('the drift check would actually fail', () => {
	// A guard on the guard: if `extract` silently returned undefined for both
	// sides, the agreement test above would pass while comparing nothing.
	const source = readFileSync(join(ROOT, 'src', 'remote.js'), 'utf8')
	assert.ok(extract(source, 'resolvePreamble') !== undefined)
	assert.equal(extract(source, 'noSuchFunctionAnywhere'), undefined)
})

/**
 * The README, which is the only runbook this project has.
 *
 * Read here rather than beside its first use, because two blocks check it: the
 * prose contract below and the documentation checks further down. A `const` in
 * the later block is in the temporal dead zone for the earlier one — which is a
 * `ReferenceError`, not a failed assertion, and it is how this file learned to
 * declare shared inputs up front.
 */
const README = readFileSync(join(ROOT, 'README.md'), 'utf8')

console.log('launch directories, which arrive from the device book and end up in shells')

/**
 * Characters that mean something to one of the three shells this application
 * embeds a launch directory into. Every one of them has to end up inert.
 */
const HOSTILE_DIRECTORIES = [
	'~/work" & calc.exe & "',
	'~/work; rm -rf /',
	'~/work`id`',
	'~/work$(id)',
	'~/work|whoami',
	"~/work' ; id ; '",
	'~/work%USERPROFILE%',
	'C:\\work" & calc.exe & "',
	"C:\\work'; id; '"
]

await test('a hostile launch directory cannot become a command', () => {
	// The defect this exists for was in exactly one of four branches. `cmd /c`
	// takes a single command string and `cd /d` needs its path quoted, so a
	// directory containing a double quote closed the quote and the rest became a
	// new command:
	//
	//   directory  ~/work" & calc.exe & "
	//   cmd /c     cd /d "~/work" & calc.exe & "" && dsh web --no-open --port 0
	//
	// The other three branches already escaped — `shellSingleQuote` for POSIX,
	// `windowsLiteral` inside the `-EncodedCommand` script for a Windows remote —
	// and this test holds all of them to it, because the two that look safe are
	// only safe by way of a helper that a future edit could stop using.
	for (const directory of HOSTILE_DIRECTORIES) {
		const device = { host: 'build-01.example.net', user: 'deploy', sshPort: 22, directory }

		// POSIX: the value must appear only through `shellSingleQuote`, on exactly
		// the slice `remoteCd` is supposed to pass it — the `~` comes off first and
		// the remainder is what gets quoted. Stated that way, the check also catches
		// a branch that stopped using the escaper, which a `includes("'…'")` test
		// would miss for any value with an apostrophe in it.
		const quoted = remote.shellSingleQuote(directory.startsWith('~/') ? directory.slice(2) : directory)
		const posix = remote.posixProgram(device)
		assert.ok(posix.includes(quoted), `POSIX did not quote ${JSON.stringify(directory)}`)

		// A Windows remote: a PowerShell single-quoted literal, quotes doubled.
		const windows = remote.windowsProgram(device)
		assert.ok(
			windows.includes(`$dir = '${directory.replaceAll("'", "''")}'`),
			`PowerShell embedded ${JSON.stringify(directory)} unquoted`
		)

		// The local Windows tab: the branch that cannot quote, so it must refuse.
		if (directory.includes('"') || directory.includes("'") || /[%!&|<>^]/u.test(directory)) {
			assert.throws(
				() => remote.localDshArgv('win32', directory),
				/cannot be passed to a shell safely/u,
				`cmd /c accepted ${JSON.stringify(directory)}`
			)
			assert.ok(remote.directoryProblem(directory) !== null, `${JSON.stringify(directory)} was not flagged`)
		}
	}
})

await test('a directory that needs no escaping is still accepted everywhere', () => {
	// A guard on the guard: a validator that refused everything would pass the test
	// above while making the feature unusable. These are the shapes the field is
	// actually for, and each has to survive all four branches and the contract.
	const fine = ['/srv/dsh', '~/work/dsh', 'C:\\work\\dsh', 'C:\\Program Files\\dsh', '~/a-b_c.d']
	for (const directory of fine) {
		assert.equal(remote.directoryProblem(directory), null, `${directory} was refused`)
		assert.ok(remote.posixProgram({ directory }).includes('cd '), `POSIX dropped ${directory}`)
		assert.ok(remote.windowsProgram({ directory }).includes('$dir = '), `PowerShell dropped ${directory}`)
		assert.ok(remote.localDshArgv('win32', directory)[2].includes(directory), `cmd /c dropped ${directory}`)
	}
	// No directory at all is the common case and must stay free.
	assert.equal(remote.directoryProblem(undefined), null)
	assert.equal(remote.directoryProblem(''), null)
	assert.equal(remote.localDshArgv('win32', undefined)[2], 'dsh web --no-open --port 0')
})

await test('no guest can reach the privileged bridge', () => {
	// `src/preload.js` exposes `window.dshTabs` — which can call `devices:save` and
	// therefore write every field of the device book, including the one that becomes
	// part of a shell program. That is fine for the chrome this application draws
	// and must never be true of a guest, because a guest renders a remote Harness's
	// own web UI, which is the least trusted content in the process tree.
	//
	// **There is exactly one guest preload, and it is not that one.** A local
	// Harness's page is given `src/guest-preload.js` so `add workspace` has a folder
	// chooser that does not depend on the Host being able to show a window (see the
	// README's "A host that cannot show a dialog"). What it exposes is one call with
	// no arguments that answers a path, and it cannot name a channel of its own.
	// These assertions hold that line in both directions: the privileged preload
	// reaches one contents, the guest preload reaches one tab, and neither can grow
	// into the other by accident.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	const windowPreload = main.match(/preload:\s*join\(__dirname,\s*'preload\.js'\)/gu) ?? []
	assert.equal(windowPreload.length, 1, 'the privileged preload is attached somewhere other than the window')

	const guestPreload = readFileSync(join(ROOT, 'src', 'guest-preload.js'), 'utf8')
	assert.equal(guestPreload.split('exposeInMainWorld').length - 1, 1, 'the guest preload exposes more than one global')
	assert.match(guestPreload, /exposeInMainWorld\(\s*'__DSH_DIRECTORY_PICKER__'/u)
	assert.equal(guestPreload.includes('dshTabs'), false, 'the guest preload named the privileged bridge')
	// One channel, one call: a generic `invoke` would hand the page every handler
	// the window has, which is the whole reason `preload.js` is an explicit list.
	assert.equal(guestPreload.split('ipcRenderer.invoke(').length - 1, 1, 'the guest preload can reach more than one channel')
	assert.match(guestPreload, /ipcRenderer\.invoke\('picker:chooseDirectory'\)/u)
	assert.equal(/ipcRenderer\.(?:send|sendSync|on)\(/u.test(guestPreload), false, 'the guest preload has a second, unpinned channel')

	// The attachment is decided where the rest of the guest policy lives — in the
	// main process, per tab — and the renderer only applies what the state carries.
	assert.match(main, /pathToFileURL\(join\(__dirname, 'guest-preload\.js'\)\)/u, 'the guest preload is not resolved from the app directory')
	assert.match(main, /tab\.kind === 'local' \? \{ pickerPreload: GUEST_PICKER_PRELOAD \}/u, 'the state no longer scopes the guest preload to the local tab')

	const html = readFileSync(join(ROOT, 'src', 'renderer', 'index.html'), 'utf8')
	assert.ok(!/<webview[^>]*\bpreload\b/iu.test(html), 'a webview declares its own preload')
	assert.ok(!/allowpopups/u.test(html), 'a webview was given allowpopups, which unblocks webpreferences')

	const renderer = readFileSync(join(ROOT, 'src', 'renderer', 'app.js'), 'utf8')
	const applied = renderer.match(/setAttribute\(\s*'preload'\s*,\s*([^)]*)\)/u)
	assert.ok(applied !== null, 'the renderer stopped applying the guest preload the state carries')
	assert.match(applied[1], /^\s*tab\.pickerPreload\s*$/u, 'the renderer applies a preload of its own instead of the state\'s')
	// A session-wide preload would reach every tab in that session, including a
	// remote one, which is exactly the boundary the per-tab decision draws.
	assert.equal(/setPreloads/u.test(main + renderer), false, 'a session-wide preload would reach every guest in it')

	// `will-attach-webview` is declared by Electron and unused here; that is the
	// decision, so record it rather than leaving it to be inferred.
	assert.equal(main.includes('will-attach-webview'), false, 'main.js now handles will-attach-webview; the guest policy needs reviewing')
})

console.log('the protocol a second client has to speak')

/** The generated protocol contract, which the Android client is ported from. */
const CONTRACT = JSON.parse(readFileSync(join(ROOT, 'docs', 'contract.json'), 'utf8'))

await test('the contract is current, not a stale generation', () => {
	// It is written by `tools/contract.cjs` and compared here, so it cannot drift
	// away from the code it describes. Comparing the serialization rather than the
	// parsed object also pins the formatting, which is what a regeneration diff
	// should contain: values, not whitespace.
	const onDisk = readFileSync(join(ROOT, 'docs', 'contract.json'), 'utf8')
	assert.equal(onDisk, `${JSON.stringify(CONTRACT, null, 2)}\n`, 'docs/contract.json is not in generated form')
})

await test('the contract agrees with the code it was generated from', () => {
	assert.equal(CONTRACT.readiness.linePattern, remote.READY_LINE.source)
	assert.equal(CONTRACT.readiness.lineFlags, remote.READY_LINE.flags)
	assert.equal(CONTRACT.budgets.startTimeoutMs, remote.START_TIMEOUT_MS)
	assert.equal(CONTRACT.budgets.probeTimeoutMs, remote.PROBE_TIMEOUT_MS)
	assert.equal(CONTRACT.budgets.tunnelTimeoutMs, remote.TUNNEL_TIMEOUT_MS)
	assert.equal(CONTRACT.budgets.defaultSshPort, remote.DEFAULT_SSH_PORT)
	const sample = { host: 'build-01.example.net', user: 'deploy', sshPort: 22 }
	assert.deepEqual(CONTRACT.sshOptions, remote.sshOptions(sample), 'the ssh options in the contract are not the ones the code sends')
	// Both authentication branches are part of the protocol a second client has to
	// speak: a device book now says which one its record means.
	assert.deepEqual(CONTRACT.sshAuth.key.options, remote.sshOptions(sample), 'the key branch in the contract has drifted')
	assert.deepEqual(
		CONTRACT.sshAuth.password.options,
		remote.sshPasswordOptions(sample),
		'the password branch in the contract is not the one the code sends'
	)
	assert.equal(CONTRACT.sshAuth.password.askpass.variable, askpass.PASSWORD_VARIABLE)
	assert.equal(CONTRACT.sshAuth.password.askpass.requireValue, 'force')
	assert.equal(CONTRACT.sshAuth.password.stored, false, 'the contract now promises a stored password')
	// The host-key policy is the security half of the same options, and the string
	// alone does not say which way it leans: `accept-new` reads like "no checking",
	// and the JVM library a port would use spells the permissive case almost
	// identically while accepting a *changed* key. So the argv has to carry the
	// strict form, and the contract has to say what that means.
	assert.equal(CONTRACT.hostKeys.policy, 'StrictHostKeyChecking=accept-new')
	assert.ok(CONTRACT.sshOptions.includes('StrictHostKeyChecking=accept-new'), 'the strict host-key policy is no longer passed to ssh')
	assert.equal(CONTRACT.sshOptions.includes('StrictHostKeyChecking=no'), false, 'ssh is now invoked with the permissive policy')
	assert.match(CONTRACT.hostKeys.changedHost, /refused/u, 'the contract no longer says a changed host key is refused')
	assert.match(CONTRACT.hostKeys.libraryWarning, /HostKeyRepository/u, 'the JSch warning lost the thing that fixes it')
	assert.equal(CONTRACT.platform.classifier.includes('classifyPlatform'), true)
	assert.equal(remote.classifyPlatform(0, 'Linux\n').platform, CONTRACT.platform.posixMatch)
	assert.equal(remote.classifyPlatform(1, '').platform, CONTRACT.platform.windowsMatch)
	// ssh's own failure code has to be reported as a connection failure rather
	// than mistaken for a platform — the one case where the probe proves nothing.
	assert.equal(remote.classifyPlatform(255, '').error, true)
	assert.equal(CONTRACT.platform.sshFailureExitCode, 255)
	// Every captured program is the function that produces it, byte for byte.
	for (const platform of ['posix', 'windows']) {
		const captured = CONTRACT.remoteProgram[platform]
		for (const variant of ['withoutDirectory', 'withDirectory']) {
			const directory = captured[variant].directory
			const device = directory === undefined ? sample : { ...sample, directory }
			assert.equal(captured[variant].program, remote.remoteProgram(device, platform), `${platform}.${variant}.program has drifted`)
			assert.equal(
				captured[variant].remoteCommand,
				remote.remoteCommand(remote.remoteProgram(device, platform), platform),
				`${platform}.${variant}.remoteCommand has drifted`
			)
		}
	}
	// The persistent half is captured the same way, and for the same reason: a second
	// client ports these strings, so they have to be the ones this code emits.
	assert.equal(CONTRACT.persistent.record.version, remote.HOST_RECORD_VERSION)
	assert.equal(CONTRACT.persistent.budgets.startTimeoutMs, remote.HOST_START_TIMEOUT_MS)
	assert.equal(CONTRACT.persistent.budgets.lockWaitMs, remote.HOST_LOCK_WAIT_MS)
	for (const platform of ['posix', 'windows']) {
		const captured = CONTRACT.persistent.ensure[platform]
		for (const variant of ['withoutDirectory', 'withDirectory']) {
			const directory = captured[variant].directory
			const recorded = directory === undefined ? sample : { ...sample, directory }
			assert.equal(
				captured[variant].program,
				remote.persistentEnsureProgram(recorded, platform),
				`${platform}.${variant} persistent ensure has drifted`
			)
			assert.equal(
				captured[variant].remoteCommand,
				remote.remoteCommand(remote.persistentEnsureProgram(recorded, platform), platform),
				`${platform}.${variant} persistent remoteCommand has drifted`
			)
		}
		assert.equal(captured.stop, remote.persistentStopProgram(device, platform), `${platform} persistent stop has drifted`)
	}
})

await test('the documented readiness example really parses', () => {
	// The one value in the contract that is not derived from this repository: a
	// real readiness line from a real `dsh`. It is checked against the real reader
	// rather than described, because the format is the thing a second client can
	// get wrong while every offline check still passes.
	// Both halves are pinned: the line a real `dsh` printed, and the URL the real
	// reader gets out of it. The URL on its own is *not* enough to match — that is
	// the mistake this check was written after, and the reason `example` holds the
	// whole line.
	const line = `${CONTRACT.readiness.example}\n`
	const captured = remote.readyUrl(line)
	assert.equal(captured, CONTRACT.readiness.exampleUrl, 'the example line does not yield the documented URL')
	assert.equal(remote.readyUrl(`${CONTRACT.readiness.exampleUrl}\n`), null, 'a URL without the prefix must not match')
	assert.equal(remote.readyUrl(`${line}${line}`), CONTRACT.readiness.exampleUrl, 'the first complete line must win')
	const parsed = remote.parseReadyUrl(captured)
	assert.ok(Number.isInteger(parsed.port) && parsed.port > 0, 'the example carries no usable port')
	assert.equal(typeof parsed.token, 'string', 'the example carries no session token')
	// The reader's central rule: `\S+` will happily match a URL that a pipe split
	// mid-write, so **only complete lines count** until the process is known to
	// have stopped printing. Losing the last six characters makes the token
	// shorter, not the line partial — the newline is still there.
	const truncated = `${CONTRACT.readiness.example.slice(0, CONTRACT.readiness.example.length - 6)}\n`
	// What the reader answers with is the captured URL, never the line, so the
	// expected value is the line minus its `dsh web: ` prefix.
	const expected = truncated.trimEnd().replace(/^dsh web: /u, '')
	assert.equal(remote.readyUrl(truncated), expected, 'a short but complete line is still a complete line')
	// The same bytes with nothing behind them must not resolve, because a chunk
	// boundary is not evidence that the URL finished arriving.
	assert.equal(remote.readyUrl(truncated.trimEnd()), null, 'a trailing partial line was accepted as complete')
	assert.equal(
		remote.readyUrl(truncated.trimEnd(), true),
		expected,
		'a trailing partial line must be usable once the process has stopped printing'
	)
})

await test('the contract says the plugin, not this copy, is normative', () => {
	// The suite asserts byte-parity against the plugin, so the plugin is the
	// source and `src/remote.js` is the copy. A document that tells a second
	// client to port from "the normative description in src/remote.js" points at
	// the wrong authority, and the README said exactly that until this check
	// existed.
	assert.match(CONTRACT.source.normative, /plugin/u, 'the contract no longer names the plugin as the source')
	assert.match(CONTRACT.source.copy, /src\/remote\.js/u, 'the contract no longer names this repository\'s copy')
	const android = README.slice(README.indexOf('## Android:'), README.indexOf('## Test'))
	// The claims, not a phrasing: prose in this file is hard-wrapped and lives in
	// tables *and blockquotes*, so a regex pinned to one sentence fails on a
	// re-wrap while the meaning is intact. Both artefacts are stripped before
	// matching for that reason — collapsing whitespace alone leaves the `>` that
	// a blockquote puts at the start of every wrapped line.
	const prose = android.replace(/^\s*>/gmu, '').replace(/\s+/gu, ' ')
	assert.match(prose, /src\/remote\.js` is the copy, not the original/u, 'the README no longer says src/remote.js is a copy')
	assert.match(prose, /original is the `dsh-remote-devices` Desktop plugin/u, 'the README no longer names what the original is')
	assert.match(prose, /docs\/contract\.json/u, 'the README does not point at the contract')
})

await test('the directory rule is exercised, not just stated', () => {
	// Both platform branches exist to keep `~` expanding while the rest of the
	// path stays quoted. If a future edit flattened that, the captured strings for
	// a device with a directory would equal the ones without — and this check is
	// what notices, because the values themselves would still be self-consistent.
	for (const platform of ['posix', 'windows']) {
		const captured = CONTRACT.remoteProgram[platform]
		assert.notEqual(
			captured.withDirectory.program,
			captured.withoutDirectory.program,
			`${platform}: a launch directory no longer changes the program`
		)
		// The directory has to arrive **quoted**, and each platform quotes it its
		// own way, so the literal is stated per platform rather than derived from
		// the raw value: a Windows path carries backslashes that JSON escapes, and
		// comparing the raw string would test the escaping instead of the quoting.
		const literal = platform === 'posix' ? `'work/dsh'` : `'C:\\work\\dsh'`
		assert.ok(
			captured.withDirectory.program.includes(literal),
			`${platform}: the directory is not quoted as ${literal}`
		)
	}
	assert.match(CONTRACT.remoteProgram.posix.withDirectory.program, /cd "\$HOME"\/'work\/dsh'/u, 'the POSIX tilde split changed shape')
})

console.log('window wiring')

await test('shortcuts are handled in the main process, not the page', () => {
	// Key events do not cross into a <webview> guest, so a renderer-side listener
	// only fires while focus is in the app's own chrome — which is almost never,
	// because the operator is working inside a remote interface.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	assert.match(main, /web-contents-created/u)
	assert.match(main, /before-input-event/u)
	assert.match(main, /input\.alt/u)
	const renderer = readFileSync(join(ROOT, 'src', 'renderer', 'app.js'), 'utf8')
	// **The rule is about global key handling, not about every keydown.** The password
	// dialog owns Escape while it is open, and that is a key the main process cannot
	// route usefully — it does not know which request is waiting. What must not exist
	// is a `document`- or `window`-level handler, which would compete with
	// `before-input-event` for the keys that cross that boundary.
	assert.doesNotMatch(renderer, /(?:document|window)\.addEventListener\('keydown'/u)
	assert.doesNotMatch(renderer, /(?:document|window)\.onkeydown/u)
	// The guard above would also pass a file with no key handling at all, so the
	// element-scoped listener the password dialog owns is named as the one exception.
	assert.match(renderer, /[A-Za-z_$][\w$]*\.addEventListener\('keydown'/u)
})

await test('guests are wired through both hooks, and only once', () => {
	// The headline feature is "Alt+digit works while focus is inside a remote
	// interface", and it rests on the guest's contents being wired. Electron's own
	// definition of `web-contents-created` does not say guests are included, so the
	// app takes the second, documented route as well — and a set keeps the two from
	// double-firing.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	assert.match(main, /app\.on\('web-contents-created'/u)
	assert.match(main, /contents\.on\('did-attach-webview'/u)
	assert.match(main, /if \(wired\.has\(contents\)\) return/u)
	assert.match(main, /wired\.add\(contents\)/u)
	// Both hooks must funnel into the one wiring function, or one path would drift.
	// The call-site patterns tolerate indentation on purpose: anchoring them to an
	// exact tab depth makes the check fail on a reformat, which teaches nothing.
	assert.match(main, /function wireContents\(contents\)/u)
	assert.match(main, /\n\t+wireContents\(contents\)\n/u)
	assert.match(main, /\n\t+wireContents\(guest\)\n/u)
})

await test('the embedding window is the only one that needs webviewTag', () => {
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	assert.match(main, /webviewTag: true/u)
	assert.match(main, /contextIsolation: true/u)
	assert.match(main, /nodeIntegration: false/u)
})

await test('quitting tears every tab down, except a host that is meant to outlive it', () => {
	// A remote server that is never told to stop keeps holding its port. A persistent
	// one is the deliberate exception: its record is what makes it findable again, and
	// killing it on quit would make "the Session keeps working" mean "until you close
	// the window".
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	assert.match(main, /app\.on\('before-quit'/u)
	assert.match(main, /for \(const tab of tabs\.values\(\)\) stopTab\(tab, \{ keepPage: tab\.persistent === true \}\)/u)
	// And an ordinary tab is still torn down by `connection.stop()`, which is the
	// stdin contract — not by a detach and not by a terminate.
	assert.match(main, /else connection\.stop\(\)/u)
})

await test('the teardown contract is stdin first, then the kill', () => {
	// Killing the ssh client first would drop the connection without the far side
	// ever learning it should stop, leaving an orphaned server holding the port.
	const source = readFileSync(join(ROOT, 'src', 'connect.js'), 'utf8')
	const stop = source.indexOf('\t\tstop() {')
	assert.ok(stop > -1, 'connect() exposes stop()')
	const body = source.slice(stop, source.indexOf('\n\t\t}', stop))
	assert.ok(body.indexOf('endHold()') > -1 && body.indexOf('endHold()') < body.indexOf('closeTunnel()'), 'stdin must be closed before the tunnel is closed')
	// The two halves are shared with detach() and terminate(), so their guards are
	// read where they are defined rather than inline in stop().
	const endHold = source.indexOf('const endHold = ()')
	const closeTunnel = source.indexOf('const closeTunnel = ()')
	assert.ok(endHold > -1 && closeTunnel > -1, 'the two halves of teardown are not factored out')
	assert.match(source.slice(endHold, closeTunnel), /hold\.stdin\?\.end\(\)/u)
	assert.match(source.slice(endHold, closeTunnel), /hold\.exitCode !== null/u)
	assert.match(source.slice(closeTunnel, closeTunnel + 500), /tunnel\.kill\(\)/u)
	assert.match(source.slice(closeTunnel, closeTunnel + 500), /tunnel\.exitCode === null/u)
})

await test('a persistent connection detaches instead of killing its host', () => {
	// The whole mode in one line: closing the tab means "let go". If `stop()` ended
	// the hold for a persistent device too, the host would die on every disconnect
	// and the feature would be an ordinary connect with more code.
	const source = readFileSync(join(ROOT, 'src', 'connect.js'), 'utf8')
	const stop = source.indexOf('\t\tstop() {')
	const body = source.slice(stop, source.indexOf('\n\t\t}', stop))
	assert.match(body, /if \(!persistent\) endHold\(\)/u, 'a persistent close would end the host')
	assert.match(body, /closeTunnel\(\)/u)
})

await test('every web contents gets the window-open rule, guests included', () => {
	// Setting it only on the main window leaves a link clicked inside a remote
	// interface opening an unmanaged Electron window: no tab bar, no way back.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	// Exactly one place decides where a link goes; a second handler elsewhere would
	// silently overwrite this one and drift from it later.
	assert.equal(main.split('setWindowOpenHandler').length - 1, 1)
	const wiring = main.slice(main.indexOf('function wireContents'), main.indexOf("app.on('web-contents-created'"))
	assert.match(wiring, /contents\.setWindowOpenHandler/u)
	assert.match(wiring, /action: 'deny'/u)
	assert.match(wiring, /shell\.openExternal/u)
})

await test('none of the shell-coupling machinery reappeared', () => {
	// The objective was to drop the lease / webview / slot machinery the Desktop
	// shell requires. That machinery exists only because a plugin does not own its
	// window — the lease guard, the `about:blank#<lease>` attachment ritual, the
	// sidebar-browser frame attribute, the overlay seat. This app owns its window,
	// so any of it reappearing here would be a regression, not a feature.
	const forbidden = ['shell.overlay', 'slots.inject', 'browser-acquire', 'about:blank#', 'data-sidebar-browser-frame', 'ipcRenderer.invoke(\'dsh-desktop']
	for (const name of ['main.js', 'connect.js', 'remote.js', 'devices.js', 'preload.js', 'renderer/app.js']) {
		const source = readFileSync(join(ROOT, 'src', name.replace('/', join('/', ''))), 'utf8')
		for (const needle of forbidden) {
			assert.ok(!source.includes(needle), `${name} still contains ${needle}`)
		}
	}
})

await test('a Node-mode launch fails with the diagnosis, not a TypeError', () => {
	// With ELECTRON_RUN_AS_NODE set, Electron runs the entry point as a plain Node
	// script and `require('electron')` returns a **string** — the path to the
	// binary — so `app` is undefined and the first `app.on(...)` throws
	// `Cannot read properties of undefined (reading 'on')`: a message naming a line
	// of this file and not the cause, out of a launch npm reported as successful.
	//
	// The decision is a pure function of what `require('electron')` resolved to, so
	// it is tested by calling it rather than by matching its source text. That is
	// not stylistic: this is the one failure that *cannot* be reproduced here,
	// because the environment that causes it is the environment in which the app
	// cannot be started at all. Measured — running `electron.exe .` with
	// `ELECTRON_RUN_AS_NODE=0` still takes the Node path, so the flag is tested for
	// presence, not for a value, and there is no way to launch a window from a
	// shell that has it.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	const at = main.indexOf("typeof electronApp?.on === 'function'")
	assert.ok(at > -1, 'main.js no longer decides whether it is running under Electron')
	const close = main.indexOf('\n}', at)
	assert.ok(close > at, 'nodeModeDiagnosis is not a plain top-level function')
	// The function is self-contained — it closes over nothing — so it can be lifted
	// out of the source and called directly.
	const decide = new Function(`${main.slice(main.indexOf('function nodeModeDiagnosis'), close + 2)}; return nodeModeDiagnosis`)()

	// The real shape: Electron's `app` has `on`. The guard must not false-fire.
	assert.equal(decide({ on: () => {} }), null, 'the guard rejects a working Electron app')
	assert.equal(decide({ on() {}, whenReady: () => {} }), null, 'the guard rejects a working Electron app')
	// The Node-mode shape, measured: a string holding the binary path. Built from
	// this repository's own location rather than typed in, so moving the checkout
	// cannot leave a path here that describes a directory that no longer exists —
	// which is exactly what happened when the two repositories were consolidated
	// under one parent.
	const nodeModeValue = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
	const message = decide(nodeModeValue)
	assert.ok(typeof message === 'string', 'the guard accepts the string require(electron) returns in Node mode')
	assert.match(message, /ELECTRON_RUN_AS_NODE/u, 'the diagnosis does not name the variable')
	assert.match(message, /ELECTRON_RUN_AS_NODE = \$null/u, 'the diagnosis does not say how to clear it')
	assert.match(message, /unset ELECTRON_RUN_AS_NODE/u, 'the diagnosis has no POSIX remedy')
	// And the TypeError it replaces, kept honest: this is what the reader saw.
	assert.throws(() => {
		/** @type {any} */
		const app = undefined
		app.on('web-contents-created', () => {})
	}, /Cannot read properties of undefined|Cannot read property/u)

	// It has to stop the process and run before any Electron API is touched, or it
	// can never fire. API calls are matched as leading statements, because the
	// file's own comments quote `app.on(...)` while explaining this very guard.
	const guard = main.slice(main.indexOf('nodeModeDiagnosis(app)'), main.indexOf("const LOCAL_ID"))
	assert.match(guard, /process\.exit\(1\)/u, 'the guard does not stop the process')
	const firstCall = /^[ \t]*(?:app|ipcMain|shell)\.[A-Za-z]+\(|^[ \t]*new BrowserWindow\(/mu.exec(main)
	assert.ok(firstCall !== null, 'main.js no longer calls any Electron API')
	assert.ok(main.indexOf('nodeModeDiagnosis(app)') < firstCall.index, `the guard runs after ${firstCall[0].trim()}`)
	// The guard must consult the real `app`, not some other binding.
	assert.match(guard, /nodeModeDiagnosis\(app\)/u)
})

console.log('the documentation this app is debugged from')

await test('the README instructs a version check that the environment cannot poison', () => {
	// Measured: in a shell with ELECTRON_RUN_AS_NODE set, the documented
	// `electron.exe --version` answers `v24.18.1` for a healthy 44.0.0 binary.
	// The README therefore has to carry both the warning and the check that reads
	// the version out of the file, where no environment variable can reach it.
	assert.match(README, /ELECTRON_RUN_AS_NODE/u, 'the README does not mention the variable that breaks the check it documents')
	assert.match(README, /VersionInfo\.ProductVersion/u, 'the README has no environment-independent version check')
})

await test('every environment variable the README names is one the code reads', () => {
	// A documented knob that nothing reads is worse than no documentation: the
	// operator sets it, sees the same behaviour, and concludes the failure is
	// something else. This is the check that would have caught the README calling
	// the scratch-directory variable by a name no file contained.
	const sources = ['src/main.js', 'src/connect.js', 'src/devices.js', 'src/remote.js', 'src/localdsh.js', 'src/preload.js', 'src/askpass.js', 'tools/smoke.mjs', 'tools/main.mjs', 'tools/renderer.mjs', 'tools/live-connect.mjs', 'tools/connect.mjs', 'tools/readiness.cjs', 'tools/contract.cjs']
	const code = sources.map((file) => readFileSync(join(ROOT, file), 'utf8')).join('\n')
	const documented = new Set([...README.matchAll(/`(DSH_[A-Z0-9_]+)`/gu)].map((match) => match[1]))
	assert.ok(documented.size > 0, 'the README documents no DSH_ environment variable')
	for (const name of documented) {
		assert.ok(code.includes(name), `the README documents ${name} but no source file mentions it`)
	}
	// The reverse direction is not required — the suites read variables the README
	// has no reason to document — but the one that selects the scratch directory
	// is documented and the spelling is load-bearing, so pin it.
	assert.ok(documented.has('DSH_TABS_TEST_HOME'), 'the README no longer documents DSH_TABS_TEST_HOME')
	assert.match(readFileSync(join(ROOT, 'tools', 'main.mjs'), 'utf8'), /DSH_TABS_TEST_HOME/u)
})

await test('no heading in the README is empty', () => {
	// A heading with nothing under it reads as a section that was meant to exist.
	// One did: a duplicate `### The Electron version is pinned` with three blank
	// lines beneath it, left behind by an edit.
	const lines = README.split(/\r?\n/u)
	for (const [index, line] of lines.entries()) {
		if (!/^#{1,6} /u.test(line)) continue
		const rest = lines.slice(index + 1).filter((next) => next.trim() !== '')
		assert.ok(rest.length > 0, `the README ends with an empty heading: ${line}`)
		assert.ok(!/^#{1,6} /u.test(rest[0]), `the heading "${line}" has no content under it`)
	}
})

await test('every local link in the README resolves to a file', () => {
	// The studies this app is decided by live in `docs/`, and the README is the
	// only door to them: a path that has been moved or renamed is a dead end that
	// nothing else would notice, because no source file names those documents.
	// External links are not fetched — this suite is offline by design.
	const links = [...README.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)].map((match) => match[1])
	const local = links.filter((href) => !/^[a-z][a-z0-9+.-]*:/iu.test(href) && !href.startsWith('#'))
	for (const href of local) {
		const target = decodeURIComponent(href.split('#')[0])
		assert.ok(
			existsSync(join(ROOT, target)),
			`the README links to ${href}, which is not in this repository`
		)
	}
	assert.ok(local.length >= 2, 'the README no longer links to the feasibility studies')
})

console.log('what this repository is allowed to carry')

/**
 * The repository is about to be somebody else's checkout, and two kinds of string
 * must not survive the trip: a path that only exists on the machine this was built
 * on, and anything that describes that machine's owner or their network.
 *
 * The checks below are deliberately pattern-based rather than a list of the names to
 * avoid. **A check that spells out a secret publishes it**, and the file that
 * enforces this rule is read by exactly the people the rule protects it from.
 */

/**
 * Every drive-absolute path this repository may contain, with what it is.
 *
 * A fixture is not a location: these are strings that make a shell or a quoting rule
 * do something, and none of them is expected to exist anywhere.
 */
const ALLOWED_ABSOLUTE = [
	'C:\\Windows', // the OS's own directory: the fallback when `SystemRoot` is unset
	'C:\\work', // the fixture launch directory, in every branch that quotes one
	'C:\\Program', // the same fixture with a space in it; the match stops at the space
	'C:\\nope', // a transcript fixture for a `Set-Location` that failed
	'C:\\definitely-not-a-directory-dsh-tabs', // the README's measured example of that same failure
	'C:\\…', // an elided path: the redacted form is allowed, the real one is not
	'C:\\Users\\…'
]

/**
 * A drive-absolute path, and the two things that keep this from matching code.
 *
 * The drive letter must be **uppercase** and must not follow a letter. Without both
 * rules this fires on things that are not paths at all: a regular expression's
 * `\b:\s*` reads as drive `b`, `http:\/\/` reads as drive `p`, and a template
 * literal's `\n${…}` reads as drive `n`. Every one of those is lowercase, and every
 * drive letter written in this repository is not.
 */
const DRIVE_PATH = /(?<![A-Za-z])[A-Z]:\\[^\s"'`|<>()[\]]*/gu

/**
 * Addresses that may appear: loopback, the unspecified address, one Windows
 * capability name that only looks like an address, and the two fixtures.
 */
const ALLOWED_ADDRESSES = new Set(['0.0.0.0', '0.0.1.0', '127.0.0.0', '127.0.0.1', '10.0.0.2', '10.0.0.3'])

/** Ranges that describe somebody's network rather than an example. */
const PRIVATE_RANGE = /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/u

/** A user profile, in the three spellings that reach a published file. */
const PROFILE_PATHS = [
	/[A-Za-z]:\\Users\\(?!…)/u,
	/\/Users\/[A-Za-z0-9._-]+\//u,
	/\/home\/[A-Za-z0-9._-]+\//u
]

/**
 * Every text file this repository would hand to a clone.
 *
 * Directories the suites and capture runs create are skipped: they hold the
 * operator's own data by design, and `.gitignore` is what keeps them out of a commit.
 * `dist` is the same rule for `npm run dist`: the installer, the unpacked app and
 * `builder-debug.yml` are generated from this checkout, carry its absolute paths, and
 * are in `.gitignore`; scanning them would fail the source-hygiene checks on every
 * machine that has built the installer.
 */
function repositoryFiles() {
	const SKIP = new Set(['node_modules', '.git', '.shots', '.tmp', '.tmp-main-test', '.research', '.ssh-research', 'dist'])
	const TEXT = /\.(?:md|js|mjs|cjs|json|html|css|ps1|sh|yml|yaml|txt|svg|xml)$/u
	const NAMES = new Set(['LICENSE', '.gitignore', '.gitattributes'])
	const files = []
	const walk = (directory) => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (SKIP.has(entry.name)) continue
			const path = join(directory, entry.name)
			if (entry.isDirectory()) walk(path)
			else if (TEXT.test(entry.name) || NAMES.has(entry.name)) files.push(path)
		}
	}
	walk(ROOT)
	return files
}

const REPOSITORY_FILES = repositoryFiles()

/**
 * One file's lines, prepared for matching.
 *
 * URLs are removed first, because a URL's path segments look like a filesystem path
 * and `github.com/home/user` is nobody's home directory. Doubled backslashes are
 * collapsed, because `'C:\\work'` in JavaScript and `"C:\\work"` in JSON both name
 * `C:\work` and the check has to read what the string means, not how it is escaped.
 *
 * @param file - the file to read.
 * @returns the prepared lines with their numbers.
 */
function preparedLines(file) {
	return readFileSync(file, 'utf8')
		.split(/\r?\n/u)
		.map((text, index) => ({
			number: index + 1,
			text: text.replace(/https?:\/\/\S+/gu, '').replace(/\\\\/gu, '\\')
		}))
}

await test('no file names a directory that only exists on the machine this was built on', () => {
	const offences = []
	for (const file of REPOSITORY_FILES) {
		for (const { number, text } of preparedLines(file)) {
			for (const match of text.matchAll(DRIVE_PATH)) {
				if (ALLOWED_ABSOLUTE.some((allowed) => match[0].startsWith(allowed))) continue
				offences.push(`${relative(ROOT, file)}:${number}  ${match[0]}`)
			}
		}
	}
	assert.deepEqual(
		offences,
		[],
		`a drive-absolute path a reader cannot resolve:\n${offences.join('\n')}\n` +
			'Write the place, not the path: `<root>\\dsh-electron-test`, or an elided `C:\\…`.'
	)
})

await test('no file names a user profile, a private address or somebody\'s machine', () => {
	const offences = []
	for (const file of REPOSITORY_FILES) {
		for (const { number, text } of preparedLines(file)) {
			for (const pattern of PROFILE_PATHS) {
				const match = pattern.exec(text)
				if (match !== null) offences.push(`${relative(ROOT, file)}:${number}  ${match[0]}  (a user profile)`)
			}
			for (const match of text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/gu)) {
				if (ALLOWED_ADDRESSES.has(match[0])) continue
				if (!PRIVATE_RANGE.test(match[0])) continue
				offences.push(`${relative(ROOT, file)}:${number}  ${match[0]}  (a private address)`)
			}
		}
	}
	assert.deepEqual(
		offences,
		[],
		`something that describes the machine this was built on:\n${offences.join('\n')}\n` +
			'Use the loopback address, a documentation range, or one of the fixtures.'
	)
})

await test('the screenshots a capture run produces cannot be committed by accident', () => {
	// They are evidence, and they show a real device book: host names, SSH users and
	// the operator's own machines in the tab bar. `tools/shot.ps1` writes them into
	// `.shots`, and a directory left out of `.gitignore` is one `git add -A` away
	// from being published.
	const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8')
	assert.match(ignore, /^\.shots\/$/mu, '.shots/ is not ignored, so a capture run can be committed')
	assert.match(ignore, /^node_modules\/$/mu, 'node_modules/ is not ignored')
})

await test('the two guards above would actually fire', () => {
	// A guard that has never been seen to fail is a guard that may be matching
	// nothing at all — and these two are the kind that fail silently, because a
	// pattern that stopped matching reports exactly what a clean repository reports.
	//
	// The samples are assembled rather than written out. This file is scanned by the
	// checks it defines, so a literal here would be an offence in it.
	const profile = ['C:', 'Users', 'someone', 'work', 'dsh'].join('\\')
	const found = [...profile.matchAll(DRIVE_PATH)].map((match) => match[0])
	assert.ok(found.length > 0, 'the drive-path pattern no longer matches a drive path')
	assert.ok(
		!ALLOWED_ABSOLUTE.some((allowed) => found[0].startsWith(allowed)),
		'a path belonging to somebody is on the allowlist'
	)
	assert.ok(
		PROFILE_PATHS.some((pattern) => pattern.test(profile)),
		'the profile pattern no longer matches a user profile'
	)

	const address = ['192', '168', '1', '10'].join('.')
	assert.ok(PRIVATE_RANGE.test(address), 'the private-range pattern no longer matches a private address')
	assert.ok(!ALLOWED_ADDRESSES.has(address), 'a private address is on the allowlist')
})

console.log('the icon, which is generated and can therefore be regenerated wrong')

await test('the icon carries every size, and each entry is the image it claims to be', () => {
	// `assets/icon.ico` is built from `assets/icon.svg` by two scripts, and a
	// regeneration that goes wrong produces a file that still looks like a file: an
	// offset past the end, an entry whose declared size disagrees with its own image,
	// a missing 16-pixel rung. None of that is visible until it is on somebody's
	// desktop, and then it is an icon that draws as garbage.
	const ico = readFileSync(join(ROOT, 'assets', 'icon.ico'))
	assert.equal(ico.readUInt16LE(0), 0, 'the reserved field is not zero')
	assert.equal(ico.readUInt16LE(2), 1, 'the file does not declare itself an icon')
	const count = ico.readUInt16LE(4)
	assert.ok(count >= 6, `the icon has only ${String(count)} sizes`)

	const sizes = []
	for (let index = 0; index < count; index++) {
		const entry = 6 + index * 16
		const width = ico.readUInt8(entry) || 256
		const height = ico.readUInt8(entry + 1) || 256
		const length = ico.readUInt32LE(entry + 8)
		const offset = ico.readUInt32LE(entry + 12)
		assert.ok(offset + length <= ico.length, `entry ${String(index)} runs past the end of the file`)
		assert.equal(ico.readUInt32BE(offset), 0x89504e47, `entry ${String(index)} is not a PNG`)
		assert.equal(ico.readUInt32BE(offset + 16), width, `entry ${String(index)} disagrees about its width`)
		assert.equal(ico.readUInt32BE(offset + 20), height, `entry ${String(index)} disagrees about its height`)
		sizes.push(width)
	}
	// 16 is the size that decides whether the drawing works at all; 256 is what a shell
	// asks for when it wants a preview.
	for (const required of [16, 32, 48, 256]) {
		assert.ok(sizes.includes(required), `the icon has no ${String(required)} pixel entry`)
	}

	// Both drawings, because the .ico cannot be regenerated without them: the small
	// rungs come from `icon-small.svg` and every other size from `icon.svg`. Which
	// entry came from which file is not something this suite can see — that would need
	// a PNG decoder — so what it pins is that both sources are still here.
	for (const file of ['icon.svg', 'icon-small.svg', 'icon.ico', 'icon-256.png', 'icon-512.png']) {
		assert.ok(existsSync(join(ROOT, 'assets', file)), `assets/${file} is missing`)
	}
})

await test('no XML in this repository carries a comment a parser would reject', () => {
	// Measured, by the operator opening the file: `assets/icon.svg` said `--accent` and
	// `--bg` in its comment — CSS variables, which is how the palette is named
	// everywhere else in this project — and a double hyphen is not allowed inside an
	// XML comment. The browser showed a parse error and nothing else, which is a
	// spectacular way for an icon to fail: the file that draws the icon could not be
	// opened.
	//
	// The render pipeline did not catch it, and could not have: Chromium was handed the
	// SVG inside an HTML page, and HTML's parser is lenient about exactly this. Neither
	// does the .ico check above — the rasterised assets were correct, because the parser
	// that made them was the forgiving one.
	const files = REPOSITORY_FILES.filter((file) => /\.(?:svg|xml)$/u.test(file))
	assert.ok(files.length > 0, 'no SVG or XML file was scanned at all')
	for (const file of files) {
		const text = readFileSync(file, 'utf8')
		for (const comment of text.matchAll(/<!--([\s\S]*?)-->/gu)) {
			assert.doesNotMatch(comment[1], /--/u, `${relative(ROOT, file)}: a comment contains a double hyphen`)
			assert.doesNotMatch(comment[1], /-$/u, `${relative(ROOT, file)}: a comment ends with a hyphen`)
		}
	}
})

console.log('electron api contract')

/**
 * Read Electron's own type declarations.
 *
 * A GUI launch is not available while building this: the environment that runs
 * these suites sets `ELECTRON_RUN_AS_NODE`, and with that set — to any value,
 * including `0` — the Electron binary runs the entry point as plain Node, so no
 * window can be opened to observe anything in. An API used with the wrong name or
 * the wrong shape would then surface only as a runtime failure on the operator's
 * machine. Electron ships the answer, so the contract is checked against its own
 * declarations rather than assumed.
 *
 * @returns the declaration text.
 */
function electronTypes() {
	return readFileSync(join(ROOT, 'node_modules', 'electron', 'electron.d.ts'), 'utf8')
}

/**
 * The declared `Input` interface, which is what `before-input-event` hands over.
 * @returns the declaration block.
 */
function inputBlock() {
	const types = electronTypes()
	const at = types.indexOf('interface Input {')
	assert.ok(at > -1, 'the Input interface is declared')
	return types.slice(at, types.indexOf('\n  }', at))
}

await test('the Input object has the fields the shortcut reads', () => {
	// `input.code` is the layout-independent DOM code, which is why Alt+digit works
	// on a layout where the shifted digit is not a digit. `isAutoRepeat` matters:
	// holding the key would otherwise cycle through tabs.
	const block = inputBlock()
	for (const field of ['code: string', 'isAutoRepeat: boolean', 'alt: boolean', 'control: boolean', 'meta: boolean', 'shift: boolean', 'type: string']) {
		assert.ok(block.includes(field), `Input has no ${field}`)
	}
})

await test('the declaration confirms the semantics the router relies on', () => {
	// The router matches /^(?:Digit|Numpad)([1-9])$/ against `input.code`, and it
	// treats `input.type` as a plain string whose interesting value is `keyDown`.
	// Both of those are load-bearing and neither can be observed without launching
	// a window, so they are checked against Electron's own documentation.
	const block = inputBlock()
	assert.match(block, /Equivalent to KeyboardEvent\.code/u)
	assert.match(block, /Equivalent to KeyboardEvent\.repeat/u)
	assert.match(block, /Either `keyUp` or `keyDown`/u)
})

await test('every event and method the main process depends on exists', () => {
	const types = electronTypes()
	const wanted = [
		["on(event: 'web-contents-created'", 'App.on(web-contents-created)'],
		["on(event: 'before-quit'", 'App.on(before-quit)'],
		["on(event: 'second-instance'", 'App.on(second-instance)'],
		['requestSingleInstanceLock', 'App.requestSingleInstanceLock'],
		["on(event: 'before-input-event'", 'WebContents.on(before-input-event)'],
		["on(event: 'did-attach-webview'", 'WebContents.on(did-attach-webview)'],
		['setWindowOpenHandler(', 'WebContents.setWindowOpenHandler'],
		['openExternal(', 'shell.openExternal'],
		['titleBarOverlay?', 'BrowserWindow titleBarOverlay'],
		['titleBarStyle?', 'BrowserWindow titleBarStyle'],
		['trafficLightPosition?', 'BrowserWindow trafficLightPosition'],
		['setTitleBarOverlay(', 'BrowserWindow.setTitleBarOverlay'],
		['setBackgroundColor(', 'BrowserWindow.setBackgroundColor'],
		['shouldUseDarkColors', 'NativeTheme.shouldUseDarkColors'],
		["on(event: 'updated'", 'NativeTheme.on(updated)'],
		['webviewTag?', 'WebPreferences webviewTag'],
		['sandbox?: boolean', 'WebPreferences sandbox']
	]
	for (const [needle, label] of wanted) {
		assert.ok(types.includes(needle), `${label} is not in electron.d.ts`)
	}
})

await test('the version flag is answered before anything can be created', () => {
	// A packaged Electron application has no `--version` of its own: a build that
	// ignores the flag comes up as a *second window with a second local Harness*, and
	// returns nothing to the shell that asked. The answers themselves are checked as
	// behaviour in `tools/main.mjs`; this is the structural half — the answers have to
	// be decided before the window, the boot chain or the lock, or there is something
	// already running by the time they are printed.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	const answer = main.indexOf('const answer = launchAnswer(')
	const lock = main.indexOf('app.requestSingleInstanceLock()')
	const boot = main.indexOf('void app')
	assert.ok(answer > -1, 'the launch answer is not consulted at all')
	assert.ok(answer < lock, 'the version answer is decided after the single-instance lock')
	assert.ok(answer < boot, 'the version answer is decided after the boot chain')
	assert.match(main.slice(answer, answer + 200), /process\.exit\(0\)/u)
	// And the second instance registers nothing rather than registering and quitting:
	// anything set up on the way out is another Harness, which is the duplicate this
	// whole guard is for.
	assert.match(main, /const owned = app\.requestSingleInstanceLock\(\)/u)
	assert.match(main, /if \(!owned\) \{/u)
	assert.match(main, /\} else \{\n\tapp\.on\('second-instance'/u)
})

await test('a second launch during startup does not crash the first one', () => {
	// **This is a crash that shipped, and it was found in the installed build rather
	// than here.** `app.on('second-instance', …)` reads `mainWindow`, and a `let`
	// cannot be read until its declaration has been evaluated. With that declaration
	// below the handler, a second launch arriving while `main.js` was still being
	// evaluated threw `ReferenceError: Cannot access 'mainWindow' before
	// initialization` inside the handler, and Electron answered with a main-process
	// error dialog over the running application — the installed window's title was
	// `Error`, and the dialog named `main.js:164:3`.
	//
	// The window for it is the whole of the rest of the module, which a first launch
	// spends tens of milliseconds inside. A temporal benchmark would be a race; this
	// is not one: `Module._load` is replaced, and the script the application's own
	// loader runs for `src/main.js` fires `second-instance` from a `setImmediate`
	// **scheduled before `main.js` is evaluated**. Node runs it as soon as the module
	// body returns to the event loop, which is the last moment a launch can arrive
	// while the first instance is still loading — so it fails on the old order every
	// time and passes on the fixed one every time.
	const recorded = []
	const stub = {
		app: {
			on(event, listener) {
				if (event === 'second-instance') {
					// Before the body runs: the arrival this check exists for.
					setImmediate(() => {
						try {
							listener()
							recorded.push({ ok: true })
						} catch (error) {
							recorded.push({ ok: false, message: error instanceof Error ? error.message : String(error) })
						}
					})
				}
			},
			whenReady: () => new Promise(() => {}),
			requestSingleInstanceLock: () => true,
			quit: () => {},
			exit: () => {}
		},
		BrowserWindow: class {},
		ipcMain: { handle: () => {}, on: () => {} },
		// `main.js` subscribes to the native theme while it is being evaluated, so the
		// stub has to answer. Its values are never read in this check: no window exists.
		nativeTheme: { shouldUseDarkColors: true, on: () => {} },
		shell: { openExternal: () => {} }
	}
	const Module = require('node:module')
	const original = Module._load
	const entry = require.resolve(join(ROOT, 'src', 'main.js'))
	Module._load = function load(request, parent, isMain) {
		if (request === 'electron') return stub
		return original.call(this, request, parent, isMain)
	}
	try {
		delete require.cache[entry]
		require(entry)
	} finally {
		Module._load = original
		delete require.cache[entry]
	}

	// A macrotask boundary is what the `setImmediate` above needs; one turn of the
	// event loop is not enough.
	const waited = new Promise((resolve) => {
		setTimeout(resolve, 50)
	})
	return waited.then(() => {
		assert.equal(recorded.length, 1, 'the second-instance handler was never registered')
		assert.equal(
			recorded[0].ok,
			true,
			`the second-instance handler threw while the application was still loading: ${String(recorded[0].message)}`
		)
	})
})

await test('the Web UI marker the readiness check looks for is the real one', () => {
	// `waitForHttpReady` decides "is this the app?" by looking for the mount point in the
	// document, because a status code cannot tell the Web UI apart from the server's
	// one-line or empty refusal — and a guest navigated to a refusal is a blank tab that
	// reloading cannot fix. The marker is therefore a string in someone else's document,
	// and this is where it is checked against the installed frontend: a release that
	// renames the mount point fails here rather than in an operator's window.
	const connect = require(join(ROOT, 'src', 'connect.js'))
	const candidates = [
		join(ROOT, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.html'),
		join(homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.html')
	]
	const found = candidates.find((candidate) => existsSync(candidate))
	if (found === undefined) {
		console.log('  SKIP no dsh-web-frontend on this machine to check the marker against')
		return
	}
	const html = readFileSync(found, 'utf8')
	assert.ok(
		html.includes(connect.APP_MOUNT),
		`${found} does not contain ${connect.APP_MOUNT}, so every connect would be reported as a refusal`
	)
})

await test('a guest that fails to load is retried, and then rebuilt', () => {
	// **The blank tab, handled where it is visible.** Before this, a guest navigated to
	// something that is not the Web UI — a refusal, a transport error — left a flat
	// rectangle with nothing anywhere that said so, and the only ways out were the tab's
	// restart or restarting the application. The renderer now repairs the one document:
	// `did-fail-load` retries on a schedule, and when the schedule runs out the entry is
	// dropped so the next state push builds a new element, which is a new navigation.
	//
	// Two filters in there are load-bearing and are asserted by name, because each one
	// alone is enough to make the repair fire on healthy tabs: `ERR_ABORTED` is what a
	// navigation replaced by a newer one reports, and a subresource failing is not a
	// blank tab.
	const renderer = readFileSync(join(ROOT, 'src', 'renderer', 'app.js'), 'utf8')
	assert.match(renderer, /addEventListener\('did-fail-load'/u)
	assert.match(renderer, /event\.errorCode === -3/u, 'ERR_ABORTED is not filtered out')
	assert.match(renderer, /event\.isMainFrame === false/u, 'a failed subresource would trigger a reload')
	assert.match(renderer, /addEventListener\('render-process-gone'/u)
	assert.match(renderer, /const GUEST_RETRY_DELAYS_MS = \[/u)
	// And the retry is wired into creation, not merely defined next to it.
	assert.match(renderer, /wireGuest\(view, tab\.id\)/u)
})

await test('the connect path has no Electron dependency', () => {
	// Not a style preference: this is what lets tools/live-connect.mjs drive the
	// riskiest code in the app against a real device without a window. An
	// `require('electron')` anywhere in here would take that away.
	for (const name of ['connect.js', 'remote.js', 'devices.js']) {
		const source = readFileSync(join(ROOT, 'src', name), 'utf8')
		assert.doesNotMatch(source, /require\(['"]electron['"]\)/u, `${name} requires electron`)
	}
})

console.log('the device book')

await test('a persistent device gets a stable local port, because the port is the origin', () => {
	// The browser keys its cookie and the page's own "last Session" by origin, so the
	// local forward port has to be a property of the record rather than of a run. It is
	// derived from the id, so two windows that hand-edit the book agree about it.
	assert.equal(devices.deriveLocalPort('dev-a'), devices.deriveLocalPort('dev-a'))
	assert.notEqual(devices.deriveLocalPort('dev-a'), devices.deriveLocalPort('dev-b'))
	const persistent = devices.normalize({ id: 'dev-a', host: 'h', user: 'u', mode: 'persistent' })
	assert.equal(persistent.mode, 'persistent')
	assert.equal(persistent.localPort, devices.deriveLocalPort('dev-a'))
	// A named port wins; turning the mode off drops the field instead of leaving a
	// stale one in the book; and the mode survives an edit that does not mention it,
	// like the cached platform does.
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u', mode: 'persistent', localPort: 41234 }).localPort, 41234)
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u', mode: 'session' }).localPort, undefined)
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u' }, persistent).mode, 'persistent')
	// The default book has no mode at all, so an older build's file stays valid.
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u' }).mode, undefined)
})

await test('a DSH home is refused when it cannot be passed to a shell', () => {
	// The same rule, and the same reason, as a launch directory: `%VAR%` and `!VAR!`
	// expand even inside double quotes, so escaping is not attempted.
	assert.throws(() => devices.normalize({ id: 'dev-a', host: 'h', user: 'u', mode: 'persistent', home: '/srv/a"b' }), /DSH home/u)
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u', home: '/srv/dsh' }).home, '/srv/dsh')
	assert.equal(devices.normalize({ id: 'dev-a', host: 'h', user: 'u' }).home, undefined)
})

await test('the device book is never read-modify-written unserialized', async () => {
	// `load()` then `save()` is a lost update the moment anything else writes in
	// between: the loser's changes vanish. It was not hypothetical here — every tab
	// activation persists a detected platform, and the popover edits the same file,
	// so clicking an uncached device while saving an edit could resurrect a device
	// that had just been removed or drop the edit that had just been saved.
	// Measured: the suite that drives both paths failed about one run in three.
	//
	// This runs against the real book in a scratch `DSH_HOME`, which `tools/main.mjs`
	// also uses — so it is written to be harmless, and it leaves the file as it found
	// it. The last change below re-saves the list it read.
	const book = require(join(ROOT, 'src', 'devices.js'))
	assert.equal(typeof book.mutate, 'function', 'devices.js no longer serializes book writes')

	// It has to actually serialize: a slow change must finish before the next one
	// reads, or the second would read the pre-change book. This is the whole
	// contract, and it is why the check does not merely grep for `mutate`.
	const seen = []
	await Promise.all([
		book.mutate(async () => {
			seen.push('a reads')
			await new Promise((resolve) => {
				setTimeout(resolve, 25)
			})
			seen.push('a writes')
			return []
		}),
		book.mutate((stored) => {
			seen.push(`b reads ${String(stored.length)}`)
			return stored
		})
	])
	assert.deepEqual(seen, ['a reads', 'a writes', 'b reads 0'], `a mutation ran before the previous one finished: ${seen.join(', ')}`)

	// A change that declines leaves the book alone rather than emptying it — the
	// shape `persistPlatform` uses when its device has since been removed.
	assert.equal(await book.mutate(() => undefined), undefined)

	// A rejected mutation must not poison the ones behind it, or one bad edit would
	// fail every later one with the same stale error.
	await assert.rejects(
		book.mutate(() => {
			throw new Error('deliberate')
		}),
		/deliberate/u
	)
	assert.ok(Array.isArray(await book.mutate((stored) => stored)), 'the chain was left rejected by a failed mutation')

	// And no handler may go back to doing it by hand. The scan is bounded so it
	// cannot match across two unrelated handlers.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	assert.doesNotMatch(main, /await devices\.load\(\)[\s\S]{0,400}?await devices\.save\(/u, 'a handler reads and writes the book without serialization')
})

/**
 * The block of declarations that starts at `start`.
 *
 * A brace counter rather than a regular expression: the light palette is a
 * `:root` *inside* a media query, so the text between two matches of `:root`
 * contains the outer braces as well.
 *
 * @param text - the stylesheet.
 * @param start - where to look for the opening brace.
 * @returns the block's contents, or an empty string.
 */
function blockAt(text, start) {
	if (start < 0) return ''
	const open = text.indexOf('{', start)
	if (open === -1) return ''
	let depth = 0
	for (let at = open; at < text.length; at += 1) {
		if (text[at] === '{') depth += 1
		if (text[at] === '}') {
			depth -= 1
			if (depth === 0) return text.slice(open + 1, at)
		}
	}
	return ''
}

/**
 * Every custom property a block declares, by name.
 *
 * @param block - the inside of a declaration block.
 * @returns the name-to-value map.
 */
function declaredVariables(block) {
	const values = new Map()
	for (const match of block.matchAll(/(--[a-z-]+)\s*:\s*([^;]+);/gu)) values.set(match[1], match[2].trim())
	return values
}

/**
 * Whether a declaration holds a colour rather than a length.
 *
 * `--key: #636878` and `--shadow-popover: 0 18px 48px #0009` both count; the
 * chrome height and the corner radius do not, because the light window wants the
 * same geometry and redefining it would only be noise.
 *
 * @param value - a declaration's value.
 * @returns true when it names a colour.
 */
function holdsColour(value) {
	return /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/iu.test(value)
}

/**
 * Colour declarations the light palette fails to define.
 *
 * Read out of the stylesheet rather than listed here, so the next colour added to
 * the dark set cannot be forgotten in the light one: a surface that keeps the
 * dark value in a light window is the bug the second palette exists to remove.
 *
 * @param css - a stylesheet.
 * @returns the variable names that have no light value, and any the light block
 *   invents.
 */
function missingLightValues(css) {
	const darkAt = css.indexOf(':root')
	const lightAt = css.indexOf('@media (prefers-color-scheme: light)')
	if (darkAt === -1) return ['(no palette at all)']
	if (lightAt === -1) return ['(no light palette)']
	const dark = declaredVariables(blockAt(css, darkAt))
	const lightBlock = blockAt(css, lightAt)
	const light = declaredVariables(blockAt(lightBlock, lightBlock.indexOf(':root')))
	const gaps = [...dark].filter(([name, value]) => holdsColour(value) && !light.has(name)).map(([name]) => name)
	const invented = [...light.keys()].filter((name) => !dark.has(name))
	return [...gaps, ...invented.map((name) => `${name} (light only)`)]
}

const STYLESHEET = readFileSync(join(ROOT, 'src', 'renderer', 'style.css'), 'utf8')

await test('every colour in the dark palette has a light value', () => {
	const gaps = missingLightValues(STYLESHEET)
	assert.deepEqual(gaps, [], `these keep the dark value in a light window: ${gaps.join(', ')}`)
	// `color-scheme` is what the browser draws its own controls from, so it has to be
	// pinned per palette rather than left to the user agent to guess.
	assert.match(blockAt(STYLESHEET, STYLESHEET.indexOf(':root')), /color-scheme:\s*dark/u)
	assert.match(blockAt(STYLESHEET, STYLESHEET.indexOf('@media (prefers-color-scheme: light)')), /color-scheme:\s*light/u)
})

await test('the palette guard would actually fire', () => {
	// A guard nobody has seen fail is a comment. `--chrome` is here because a length
	// must not be reported as a missing colour, which would make the check noise.
	const synthetic = ':root { --bg: #15161b; --fg: #ececf2; --chrome: 42px; }\n@media (prefers-color-scheme: light) { :root { --bg: #fbfbfd; } }'
	const gaps = missingLightValues(synthetic)
	assert.ok(gaps.includes('--fg'), `a colour with no light value was not reported: ${JSON.stringify(gaps)}`)
	assert.ok(!gaps.includes('--chrome'), 'a length was treated as a colour')
	assert.ok(missingLightValues(':root { --bg: #15161b; }').includes('(no light palette)'), 'a stylesheet with no light block passed')
})

await test('the native window colours are the stylesheet\'s own', () => {
	// The background behind the page and the caption strip are painted by the main
	// process, which cannot read a custom property. They are restated there, so this
	// is the check that the restatement is still the palette: a title bar one shade
	// off the tab bar is a seam that only appears on a machine whose theme is the
	// other one, which is exactly how this change started.
	const main = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8')
	const table = /const WINDOW_THEMES = \{([\s\S]*?\n\})/u.exec(main)
	assert.ok(table !== null, 'WINDOW_THEMES is not declared as one table')
	for (const scheme of ['dark', 'light']) {
		const entry = new RegExp(`${scheme}: \\{([^}]*)\\}`, 'u').exec(table[1])
		assert.ok(entry !== null, `WINDOW_THEMES has no ${scheme} entry`)
		for (const field of ['background', 'bar', 'symbol']) {
			assert.match(entry[1], new RegExp(`${field}: '#[0-9a-f]{6}'`, 'u'), `the ${scheme} entry has no ${field}`)
		}
	}
	const colours = new Set([...table[1].matchAll(/#[0-9a-f]{6}/gu)].map((match) => match[0]))
	for (const colour of colours) {
		assert.ok(STYLESHEET.includes(colour), `${colour} is painted natively but is not a palette value`)
	}
})

await test('the content policy covers the chrome this app draws', () => {
	const html = readFileSync(join(ROOT, 'src', 'renderer', 'index.html'), 'utf8')
	assert.match(html, /Content-Security-Policy/u)
	assert.match(html, /default-src 'none'/u)
})

await test('every local file the renderer loads exists, and is a runtime dependency', () => {
	// The renderer now loads xterm from `node_modules` as well as its own two files.
	// A path that is right in the checkout and wrong in the archive, or a library
	// dropped from `dependencies` (electron-builder installs production dependencies
	// only), is a blank or a broken terminal in the packaged application — and the
	// packaged application has no console to say why. The path is resolved exactly as
	// the file URL would resolve it, which is what makes this catch the archive case.
	const htmlPath = join(ROOT, 'src', 'renderer', 'index.html')
	const html = readFileSync(htmlPath, 'utf8')
	const sources = [...html.matchAll(/(?:src|href)="([^"]+)"/gu)]
		.map((match) => match[1])
		.filter((source) => !/^(?:https?:|data:|#)/u.test(source))
	assert.ok(sources.length >= 3, `the renderer loads only ${JSON.stringify(sources)}`)
	for (const source of sources) {
		const resolved = resolve(dirname(htmlPath), source)
		assert.ok(existsSync(resolved), `the renderer loads ${source}, which does not exist at ${resolved}`)
	}

	const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
	for (const name of ['@xterm/xterm', '@xterm/addon-fit', 'node-pty']) {
		assert.ok(manifest.dependencies?.[name] !== undefined, `${name} is not a runtime dependency`)
	}
	// A `.node` file cannot be loaded from inside an asar archive. Without this the
	// application still starts and the terminal fails with the binding's error, which
	// is exactly the kind of failure a packaging change introduces silently.
	assert.ok(
		(manifest.build?.asarUnpack ?? []).some((pattern) => pattern.includes('node-pty')),
		'node-pty is not unpacked from the asar'
	)
})

// Take the scratch book away again when this run created it. A directory left in
// the system temp directory for every run is the kind of litter that eventually
// gets mistaken for state.
if (SCRATCH !== undefined) {
	assertScratch(SCRATCH, { label: 'scratch home', alsoProtect: [ROOT] })
	rmSync(SCRATCH, { recursive: true, force: true })
}

console.log(`\n${String(passed)} checks passed${skipped === 0 ? '' : `, ${String(skipped)} skipped`}${failed === 0 ? '' : `, ${String(failed)} failed`}`)
if (failed > 0) process.exitCode = 1
