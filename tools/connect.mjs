/**
 * Offline checks for the parts of `src/connect.js` that do not need a remote.
 *
 * `tools/live-connect.mjs` proves the whole path against a real machine, but it
 * needs a reachable device and it is slow. These are the pieces underneath it —
 * port allocation, the tunnel readiness probe, and the readiness-line reader —
 * and each of them has a failure mode worth pinning down without a network.
 *
 * Usage: node tools/connect.mjs
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
const require = createRequire(import.meta.url)
const connect = require(join(ROOT, 'src', 'connect.js'))
const remote = require(join(ROOT, 'src', 'remote.js'))
const addresses = require(join(ROOT, 'src', 'addresses.js'))
const localdsh = require(join(ROOT, 'src', 'localdsh.js'))

let passes = 0
const failures = []

/**
 * Run one named check.
 * @param name - the check's description.
 * @param body - the assertions.
 */
async function test(name, body) {
	try {
		await body()
		passes += 1
		console.log(`  ok  ${name}`)
	} catch (error) {
		failures.push(name)
		console.error(`FAIL  ${name}`)
		console.error(`      ${error instanceof Error ? error.message : String(error)}`)
	}
}

/**
 * A stand-in for a spawned server process.
 * @returns a fake child with piped output.
 */
function fakeChild() {
	const child = new EventEmitter()
	child.stdout = new PassThrough()
	child.stderr = new PassThrough()
	child.exitCode = null
	child.killed = false
	child.kill = () => {
		child.killed = true
	}
	child.stdin = {
		ended: false,
		end() {
			this.ended = true
		}
	}
	return child
}

/**
 * Give the event loop a few turns, so anything appended asynchronously has landed.
 * @returns a promise that resolves after those turns.
 */
function settle() {
	return new Promise((resolve) => {
		setImmediate(() => {
			setImmediate(resolve)
		})
	})
}

/**
 * Stand in for the check that a readiness URL actually serves.
 *
 * `awaitReady` confirms the announced URL answers before it hands the connect back, and
 * that check is a real HTTP request. The line-parsing checks below write invented URLs
 * on purpose — they are about chunking and buffering, not about a server — so they use
 * this instead: a `fetch` to `127.0.0.1:1` would make them assertions about whatever
 * happens to be listening, and about how long a timeout takes.
 *
 * The check itself is covered by its own test below, against a real HTTP server, so
 * nothing here is stubbing the behaviour that matters — only the network.
 *
 * @returns the accepted answer.
 */
const servesImmediately = async () => ({ ok: true })

console.log('port allocation')

await test('an allocated port is real and bindable', async () => {
	// `--port 0` on the far side plus a locally chosen forward is the whole reason a
	// connect cannot collide with anything; if freePort handed back a dud, the
	// tunnel would fail with a confusing bind error instead.
	const port = await connect.freePort()
	assert.ok(Number.isInteger(port) && port > 0)
	await new Promise((resolve, reject) => {
		const server = createServer()
		server.once('error', reject)
		server.listen(port, '127.0.0.1', () => {
			server.close(resolve)
		})
	})
})

await test('two allocations do not hand back the same port', async () => {
	const first = await connect.freePort()
	const second = await connect.freePort()
	assert.notEqual(first, second)
})

console.log('tunnel readiness')

await test('a listening port is detected', async () => {
	const server = createServer()
	await new Promise((resolve) => {
		server.listen(0, '127.0.0.1', resolve)
	})
	const port = server.address().port
	try {
		assert.equal(await connect.waitForLocalPort(port, 2000), true)
	} finally {
		server.close()
	}
})

await test('a port with nothing behind it gives up instead of hanging', async () => {
	// `ssh -L` binds asynchronously. Navigating a guest before the forward is live
	// shows a connection-refused error page that reads as a broken device, so the
	// probe has to answer "not yet" and the caller has to treat that as fatal.
	const port = await connect.freePort()
	const started = Date.now()
	assert.equal(await connect.waitForLocalPort(port, 400), false)
	assert.ok(Date.now() - started < 4000, 'the probe did not respect its deadline')
})

console.log('the readiness line')

await test('the URL is found when it arrives in one chunk', async () => {
	const child = fakeChild()
	const lines = []
	const pending = connect.awaitReady(child, (line) => lines.push(line), 2000, servesImmediately)
	child.stdout.write('dsh web: http://127.0.0.1:42341/?token=abc\n')
	const result = await pending
	assert.equal(result.url, 'http://127.0.0.1:42341/?token=abc')
	assert.ok(lines.some((line) => line.includes('42341')))
})

await test('the URL is found when it is split across chunks', async () => {
	// The reader accumulates raw output rather than matching line by line. A stdout
	// pipe hands over whatever the writer flushed, so a URL can arrive in pieces —
	// and a line-oriented matcher would wait forever on a line that already passed.
	const child = fakeChild()
	const pending = connect.awaitReady(child, () => {}, 2000, servesImmediately)
	child.stdout.write('dsh web: http://127.0.0.')
	child.stdout.write('1:42341/?tok')
	child.stdout.write('en=abc\n')
	const result = await pending
	assert.equal(result.url, 'http://127.0.0.1:42341/?token=abc')
})

await test('a partial URL is never accepted, however it is chunked', async () => {
	// The regression this suite found: the pattern ends in `\S+`, so matching the
	// raw buffer resolved with `http://127.0.0.` and a port of NaN. Whether a
	// connect worked came down to how the OS chunked the pipe.
	assert.equal(connect.readyUrl('dsh web: http://127.0.0.'), null)
	assert.equal(connect.readyUrl('dsh web: http://127.0.0.1:4234'), null)
	assert.equal(connect.readyUrl('dsh web: http://127.0.0.1:42341/?token=abc'), null)
	assert.equal(connect.readyUrl('dsh web: http://127.0.0.1:42341/?token=abc\n'), 'http://127.0.0.1:42341/?token=abc')
	// Once the process has stopped printing, an unterminated trailing line is as
	// complete as it will ever be.
	assert.equal(connect.readyUrl('dsh web: http://127.0.0.1:42341/?token=abc', true), 'http://127.0.0.1:42341/?token=abc')
})

await test('the URL after the split one is the one that wins', async () => {
	// Two lines: a truncated-looking one that is genuinely complete, then the real
	// one. The first complete line must win, exactly as the far side printed it.
	const child = fakeChild()
	const pending = connect.awaitReady(child, () => {}, 2000, servesImmediately)
	child.stdout.write('dsh web: http://127.0.0.1:1/?token=first\n')
	child.stdout.write('dsh web: http://127.0.0.1:2/?token=second\n')
	const result = await pending
	assert.equal(result.url, 'http://127.0.0.1:1/?token=first')
})

await test('stderr is recorded, not ignored', async () => {
	// A connect that fails usually says why on stderr. A reader watching only
	// stdout reports a timeout with an empty transcript, which is the least
	// actionable failure this app can produce.
	const child = fakeChild()
	const lines = []
	const pending = connect.awaitReady(child, (line) => lines.push(line), 2000, servesImmediately)
	child.stderr.write('bash: dsh: command not found\n')
	child.stdout.write('dsh web: http://127.0.0.1:1/?token=t\n')
	await pending
	assert.ok(lines.some((line) => line.startsWith('! ') && line.includes('command not found')))
})

await test('a process that exits first reports its exit code', async () => {
	const child = fakeChild()
	const pending = connect.awaitReady(child, () => {}, 2000)
	child.exitCode = 127
	child.emit('exit', 127)
	const result = await pending
	assert.match(result.error, /exited with code 127/u)
	assert.equal(result.url, undefined)
})

await test('a process that exits says what the far side said, not just its code', async () => {
	// Measured against a real Windows host: the remote printed the sentence that
	// named the fault and the client reported only "exited with code 1", so the
	// operator had to go and find out why. The transcript did have it; the message
	// did not.
	const child = fakeChild()
	const pending = connect.awaitReady(child, () => {}, 2000)
	child.stderr.write("bash: line 1: cd: /nope: No such file or directory\n")
	child.emit('exit', 1)
	const result = await pending
	assert.match(result.error, /exited with code 1/u)
	assert.match(result.error, /No such file or directory/u, 'the reason was dropped')
})

await test('PowerShell CLIXML is decoded rather than pasted in', async () => {
	// PowerShell serialises its error stream as CLIXML whenever stderr is redirected,
	// so a Windows remote that fails sends one `<Objs …>` document. This is the real
	// shape, copied from box-b: 1131 bytes over two lines, with the sentence that
	// matters inside an `<S S="Error">` record and its newlines escaped.
	const clixml =
		'#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
		'<Obj S="progress" RefId="0"><TN RefId="0"><T>System.Object</T></TN>' +
		'<MS><AV>Preparing modules for first use.</AV></MS></Obj>' +
		'<S S="Error">Set-Location : Cannot find path \'C:\\nope\' because it does not exist._x000D__x000A_</S>' +
		'<S S="Error">At line:1 char:1108_x000D__x000A_</S>' +
		'<S S="Error">+ ... ; Set-Location -LiteralPath $dir -ErrorAction Stop; $argv  ..._x000D__x000A_</S>' +
		'</Objs>'
	const said = connect.readableStderr(clixml)
	assert.match(said, /Cannot find path/u, 'the error record was not recovered')
	assert.match(said, /does not exist/u, 'the sentence was truncated')
	// The follow-up records are PowerShell's source excerpt and its `CategoryInfo`.
	// They are for whoever edits the script, not for whoever is trying to connect, so
	// the message keeps only the first record.
	assert.ok(!said.includes('At line:1'), 'the source excerpt was pasted into the message')
	assert.ok(!said.includes('CategoryInfo'), 'the error category was pasted into the message')
	assert.ok(!said.includes('<Objs'), 'the CLIXML envelope leaked into the message')
	assert.ok(!said.includes('_x000D_'), 'the escapes were not decoded')
	assert.ok(!said.includes('\n'), 'the message is not one line')
	// The progress record is not an error and must not be quoted as one.
	assert.ok(!said.includes('Preparing modules'), 'a progress record was reported as an error')
})

await test('ordinary stderr is passed through, and a huge one is bounded', async () => {
	// A POSIX shell's stderr is already what a reader wants, so it must not be mangled.
	assert.equal(connect.readableStderr('bash: dsh: command not found\n'), 'bash: dsh: command not found')
	assert.equal(connect.readableStderr(''), '')
	assert.equal(connect.readableStderr(undefined), '')
	// And a wall of text must not become the whole failure panel.
	const long = connect.readableStderr(`x`.repeat(2000))
	assert.ok(long.length <= 301, `the message was not bounded: ${String(long.length)} chars`)
	assert.ok(long.endsWith('…'), 'the truncation is not visible')
})

await test('a spawn that never produces anything times out with a reason', async () => {
	const child = fakeChild()
	const result = await connect.awaitReady(child, () => {}, 60)
	assert.match(result.error, /never announced a URL/u)
	assert.match(result.error, /0s|1s/u)
})

await test('nothing is kept once the readiness line has settled', async () => {
	// **The reader used to hold the session's whole output and re-scan it per chunk.**
	// `raw += chunk` and `stderr += chunk` were unconditional and every chunk re-ran
	// `readyUrl(raw)`, which slices at the last newline and runs a regular expression
	// over the whole buffer — so a session that ran for an hour retained an hour of
	// output and each new chunk cost a pass over all of it. Measured with this same
	// `PassThrough`: five chunks after the resolution produced five more `onLine`
	// calls and 600 kB of retained text.
	//
	// The two halves are asserted separately because they are different mistakes. No
	// further `onLine` is what the operator sees; an unchanged `buffered()` is what the
	// process pays, and it is a claim about a private variable that only the reader
	// itself can answer for.
	const child = fakeChild()
	const lines = []
	const pending = connect.awaitReady(child, (line) => lines.push(line), 5_000, servesImmediately)
	child.stdout.write('dsh web: http://127.0.0.1:42341/?token=abc\n')
	const result = await pending
	assert.equal(result.url, 'http://127.0.0.1:42341/?token=abc')
	const afterReady = lines.length
	const held = result.buffered()
	assert.ok(held > 0, 'the reader is not accumulating at all, so this check proves nothing')
	// The trailing partial line: the original defect fed `onLine` the whole buffer as
	// one enormous line on every subsequent chunk, because nothing split it.
	child.stdout.write('x'.repeat(100_000))
	for (let index = 0; index < 5; index += 1) child.stdout.write('y'.repeat(100_000))
	child.stderr.write('z'.repeat(100_000))
	await settle()
	assert.equal(lines.length, afterReady, 'the reader transcribed output after it had its answer')
	assert.equal(result.buffered(), held, `the reader kept ${String(result.buffered() - held)} more bytes after it was done`)
})

await test('the same is true of a connect that never became ready', async () => {
	// The failure path was the worse half: the timeout fires once and a child that
	// never announces a URL keeps printing, so the buffer grew for as long as the
	// connection was up — on the path that already takes 45 seconds.
	const child = fakeChild()
	const lines = []
	const result = await connect.awaitReady(child, (line) => lines.push(line), 60)
	assert.match(result.error, /never announced a URL/u)
	const afterTimeout = lines.length
	const held = result.buffered()
	child.stdout.write('y'.repeat(200_000))
	child.stderr.write('y'.repeat(200_000))
	await settle()
	assert.equal(lines.length, afterTimeout, 'the reader transcribed output after it had given up')
	assert.equal(result.buffered(), held, `a timed-out reader kept ${String(result.buffered() - held)} more bytes`)
})

await test('a readiness URL that does not serve the app is a failed connect, not a running tab', async () => {
	// **The defect this exists for is a tab that says running and shows nothing.** The
	// readiness line is printed before the server serves, and the URL it carries is what
	// a `<webview>` is navigated to exactly once — with the token, which is what makes
	// the difference. Measured on this machine against the real server:
	//
	//     the token URL            -> 303 + Set-Cookie, then the app
	//     the same URL, no token   -> 400 in 13 ms, empty body
	//
	// An empty 400 is a blank rectangle in the window, and reloading re-asks the same
	// question. So the check is exercised against a real HTTP server, because the whole
	// claim is about what a real one answers.
	const server = createHttpServer((request, response) => {
		if (String(request.url).includes('token=')) {
			// The ordinary answer: a redirect, no body.
			response.writeHead(303, { location: './', 'set-cookie': 'dsh-auth-x=y; Path=/' })
			response.end()
			return
		}
		// The refusal, in the shape the real server uses: 400, no body.
		response.writeHead(400)
		response.end()
	})
	const port = await new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			resolve(server.address().port)
		})
	})

	try {
		// A redirect is ready: it is the normal answer, and `303` must not be mistaken
		// for the refusal.
		const good = await connect.waitForHttpReady(`http://127.0.0.1:${String(port)}/?token=abc`, 4000)
		assert.equal(good.ok, true, `a serving URL was rejected: ${String(good.reason)}`)

		// A token-less URL is refused, and refused rather than waited on: no amount of
		// waiting turns an empty 400 into the application, so the deadline must not be
		// spent on it.
		const started = Date.now()
		const bad = await connect.waitForHttpReady(`http://127.0.0.1:${String(port)}/`, 4000)
		assert.equal(bad.ok, false, 'a token-less URL was accepted')
		assert.equal(bad.settled, true, 'a refusal was treated as something to wait for')
		assert.match(bad.reason, /400/u)
		assert.ok(Date.now() - started < 1500, `the refusal was waited on for ${String(Date.now() - started)}ms`)

		// And `awaitReady` turns that into a connect failure that names the URL.
		const child = fakeChild()
		const lines = []
		const pending = connect.awaitReady(child, (line) => lines.push(line), 4000)
		child.stdout.write(`dsh web: http://127.0.0.1:${String(port)}/\n`)
		const result = await pending
		assert.equal(result.url, undefined, 'a URL that does not serve was handed over anyway')
		assert.match(result.error, /answered HTTP 400/u)
		// The transcript has to name the URL, because the URL is the thing the operator
		// would otherwise go looking for — and the failure line is prefixed like every
		// other complaint in it.
		const named = lines.find((line) => line.startsWith('! ') && line.includes(`127.0.0.1:${String(port)}`))
		assert.ok(named !== undefined, `the transcript does not name the URL it waited for: ${lines.join(' | ')}`)
	} finally {
		server.close()
	}
})

await test('a document that is not the app is not readiness either', async () => {
	// The other half of the same question, and the one a status code cannot answer: a
	// `200` with the wrong body is still a blank tab. The marker is the Web UI's own
	// mount point, so this also pins what "the app" means.
	const server = createHttpServer((_request, response) => {
		response.writeHead(200, { 'content-type': 'text/html' })
		response.end('<!doctype html><html><body><p>something else entirely</p></body></html>')
	})
	const port = await new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			resolve(server.address().port)
		})
	})
	try {
		const started = Date.now()
		const answer = await connect.waitForHttpReady(`http://127.0.0.1:${String(port)}/?token=abc`, 4000)
		assert.equal(answer.ok, false, 'a page that is not the Web UI was accepted as readiness')
		assert.equal(answer.settled, true, 'a wrong document was treated as something to wait for')
		assert.match(answer.reason, /not the Web UI/u)
		assert.ok(Date.now() - started < 1500, 'a wrong document was retried until the deadline')

		// A document that *is* it is accepted immediately.
		const good = createHttpServer((_request, response) => {
			response.writeHead(200, { 'content-type': 'text/html' })
			response.end(`<!doctype html><html><body><div ${connect.APP_MOUNT}></div></body></html>`)
		})
		const goodPort = await new Promise((resolve) => {
			good.listen(0, '127.0.0.1', () => {
				resolve(good.address().port)
			})
		})
		try {
			const accepted = await connect.waitForHttpReady(`http://127.0.0.1:${String(goodPort)}/?token=abc`, 4000)
			assert.equal(accepted.ok, true, `the app's own document was rejected: ${String(accepted.reason)}`)
		} finally {
			good.close()
		}
	} finally {
		server.close()
	}
})

console.log('the local dsh version')

await test('a version is read out of whatever the command printed', () => {
	// The shape this application has measured: `dsh --version` answers `0.2.0-rc.2\n`
	// and nothing else. The rest of these are the cases that make a parser worth
	// having rather than a `Number()` call.
	assert.equal(localdsh.parseVersion('0.2.0-rc.2\n'), '0.2.0-rc.2')
	assert.equal(localdsh.parseVersion('0.2.0'), '0.2.0')
	assert.equal(localdsh.parseVersion('  0.10.0  \r\n'), '0.10.0')
	assert.equal(localdsh.parseVersion('1.2.3+build.5\n'), '1.2.3')
	// A banner above the version must not defeat it.
	assert.equal(localdsh.parseVersion('dsh 0.2.0-rc.2\nready\n'), '0.2.0-rc.2')
	// And nothing at all must be reported as nothing, not guessed at.
	assert.equal(localdsh.parseVersion(''), null)
	assert.equal(localdsh.parseVersion('dsh: command not found\n'), null)
	assert.equal(localdsh.parseVersion(undefined), null)
})

await test('versions compare the way semver says they do', () => {
	// Numeric parts compare as numbers, which is the one a string comparison gets
	// wrong and the one that would silently pass a too-old version.
	assert.ok(localdsh.compareVersions('0.10.0', '0.9.0') > 0, '0.10.0 must beat 0.9.0')
	assert.ok(localdsh.compareVersions('0.2.0', '0.10.0') < 0)
	// A pre-release is older than the release it leads to.
	assert.ok(localdsh.compareVersions('0.2.0-rc.2', '0.2.0') < 0)
	assert.ok(localdsh.compareVersions('0.2.0', '0.2.0-rc.2') > 0)
	// Pre-release identifiers compare in order, numerically where they are numbers.
	assert.ok(localdsh.compareVersions('0.2.0-rc.2', '0.2.0-rc.10') < 0, 'rc.2 must be older than rc.10')
	assert.ok(localdsh.compareVersions('0.2.0-rc.2', '0.2.0-rc.2') === 0)
	assert.ok(localdsh.compareVersions('0.2.0-beta', '0.2.0-rc.1') < 0, 'beta before rc')
	// Build metadata is ignored, as the specification says.
	assert.equal(localdsh.compareVersions('0.2.0+x', '0.2.0+y'), 0)
})

await test('the two versions that decided this floor are on the right sides of it', () => {
	// The pair the README records: `0.1.7-rc.2` fails the first turn with a message
	// about credentials, and `0.2.0-rc.2` works. A floor that does not separate these
	// two would not have caught the failure that cost two days.
	assert.ok(
		localdsh.compareVersions('0.1.7-rc.2', localdsh.MINIMUM_VERSION) < 0,
		'the version known to fail must be below the floor'
	)
	assert.ok(localdsh.compareVersions(localdsh.MINIMUM_VERSION, localdsh.MINIMUM_VERSION) === 0)
	assert.ok(localdsh.compareVersions('0.2.0', localdsh.MINIMUM_VERSION) > 0)
})

await test('a missing version is a problem, and the message says how to fix it', () => {
	const missing = localdsh.versionProblem(null, 'dsh: command not found')
	assert.match(missing, /dsh/u)
	assert.match(missing, /npm install -g @deepseek-ai\/dsh@latest/u, 'the fix is not named')
	assert.match(missing, /command not found/u, 'what the probe said was dropped')
	// No output at all still produces a sentence rather than a dangling colon.
	const silent = localdsh.versionProblem(null, '')
	assert.match(silent, /npm install -g/u)
	assert.ok(!silent.includes('— it said:'), `an empty quote was printed: ${silent}`)
})

await test('a too-old version is a problem, and the message connects it to credentials', () => {
	const old = localdsh.versionProblem('0.1.7-rc.2', '0.1.7-rc.2\n')
	// The whole point: an operator who has just seen MISSING_CREDENTIAL has no reason
	// to suspect a version, so the message has to make that connection itself.
	assert.match(old, /0\.1\.7-rc\.2/u, 'the version found is not named')
	assert.match(old, /0\.2\.0-rc\.2/u, 'the version required is not named')
	assert.match(old, /credential/u, 'the misleading symptom is not mentioned')
	assert.match(old, /npm install -g @deepseek-ai\/dsh@latest/u, 'the fix is not named')
})

await test('a new enough version is not a problem, including the floor itself', () => {
	assert.equal(localdsh.versionProblem(localdsh.MINIMUM_VERSION, ''), null)
	assert.equal(localdsh.versionProblem('0.2.0', ''), null)
	assert.equal(localdsh.versionProblem('1.0.0', ''), null)
})

await test('the probe command asks the shell the Harness will actually be started with', () => {
	// POSIX needs `-i`: an nvm install puts its bin directory on PATH from
	// `~/.bashrc`, which a non-interactive shell never sources, so a probe without it
	// would report "not found" for a machine where the launch works.
	const posix = localdsh.versionArgv('linux')
	assert.equal(posix[0], 'bash')
	assert.ok(posix.includes('-lic'), 'the probe does not ask for an interactive login shell')
	assert.ok(posix[posix.length - 1].includes('command -v dsh'), 'a missing dsh is not distinguished from a shell error')
	// `exec` makes the child the version process itself, so the timeout's kill stops
	// it rather than the interactive shell above it.
	assert.match(posix[posix.length - 1], /exec dsh --version/u, 'the probe does not exec dsh, so a timeout can only kill the shell')
	// Windows needs `cmd /c`, because `dsh` is a `.cmd` shim Node cannot execute itself.
	// And it needs the **absolute** path to `cmd.exe`, for the reason `connect.js`
	// resolves ssh and the local Harness the same way: a packaged application is not
	// launched from a shell, so PATH is not there to be relied on — and when this was
	// the bare name, a PATH-less environment turned the version probe into "no
	// version", which the operator was told was a problem with their `dsh` install.
	const windows = localdsh.versionArgv('win32')
	assert.match(windows[0], /cmd(?:\.exe)?$/u)
	assert.ok(windows[0].includes('System32'), `the probe names cmd without resolving it: ${windows[0]}`)
	assert.deepEqual(windows.slice(1), ['/c', 'dsh --version'])
})

await test('the Windows command shell is resolved the way the other Windows launches are', () => {
	// The same three branches `connect.js` and `remote.localDshArgv` use: the
	// environment's `SystemRoot` when there is one, and the OS's own directory when
	// there is not. Both are pinned, because the fallback is what a stripped
	// environment gets and it is the case that was broken.
	const resolved = localdsh.windowsCommandShell('win32')
	assert.ok(resolved.endsWith('cmd.exe'), resolved)
	assert.ok(resolved.startsWith(process.env.SystemRoot ?? 'C:\\Windows'), resolved)
	assert.ok(resolved.includes('System32'), resolved)
})

await test('the version this machine actually has is found and accepted', async () => {
	// Not a mock: the real probe, against whatever `dsh` is on PATH here. A machine
	// without one gets the "not found" answer, which is a problem — and that is
	// correct, because the local tab cannot work there either.
	const result = await localdsh.probeLocalDsh(process.platform)
	if (result.version === null) {
		assert.ok(
			localdsh.versionProblem(null, result.output) !== null,
			'a missing version must be reported as a problem'
		)
		console.log('  (no dsh on PATH here; the missing case was checked instead)')
		return
	}
	assert.match(result.version, /^\d+\.\d+\.\d+/u)
	assert.equal(
		localdsh.versionProblem(result.version, result.output),
		null,
		`this machine's dsh (${result.version}) is below the floor the application requires`
	)
})

console.log('address selection')

await test('the real TCP probe answers a listening port and refuses a closed one', async () => {
	// Every other check here injects a probe; this one exercises the default, so
	// a broken timeout option or a socket left open cannot hide behind a stub.
	const port = await connect.freePort()
	const server = createServer()
	await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
	try {
		assert.equal(await addresses.probeTcp('127.0.0.1', port, { timeoutMs: 1000 }), true)
		const closed = await connect.freePort()
		assert.equal(await addresses.probeTcp('127.0.0.1', closed, { timeoutMs: 300 }), false)
	} finally {
		await new Promise((resolve) => server.close(resolve))
	}
})

await test('the connect path exposes address selection to direct callers and terminals', async () => {
	const overlay = ['100', '64', '0', '1'].join('.')
	const device = {
		id: 'dev-a', host: overlay, user: 'u', sshPort: 22,
		addresses: [{ host: '10.0.0.2', label: 'LAN' }], addressChoice: 'auto'
	}
	const notes = []
	const result = await connect.resolveAddress(device, {
		probe: (host) => host === '10.0.0.2',
		onLine: (line) => notes.push(line)
	})
	assert.equal(result.host, '10.0.0.2')
	assert.equal(result.device.user, 'u')
	assert.match(notes.join('\n'), /address:/u)
})

await test('a cancelled selection does not leave a connect guessing an address', async () => {
	const controller = new AbortController()
	controller.abort()
	const result = await connect.resolveAddress(
		{ host: '10.0.0.2', addresses: [{ host: '10.0.0.3' }], addressChoice: 'auto' },
		{ signal: controller.signal, probe: () => true }
	)
	assert.equal(result.cancelled, true)
})

console.log('the local host, which outlives this application')

await test('the local ensure runs the recorded-host protocol, not a child process', async () => {
	// The local tab used to spawn `dsh web` with a pipe as its stdin: on POSIX that
	// pipe closing at process exit ended the server, and on Windows the surviving
	// process had no recorded port or token for the next launch to adopt. Both are
	// why a host meant to outlive the window has to use the same detached, recorded
	// protocol a persistent remote already uses.
	const argv = connect.localHostArgv(remote.persistentEnsureProgram({}, 'posix'), 'posix')
	assert.equal(argv.command, 'bash')
	assert.deepEqual(argv.args.slice(0, 1), ['-lic'])
	assert.match(argv.args[1], /nohup dsh web/u)
	assert.match(argv.args[1], /host\.json/u)
	assert.match(argv.args[1], /HOST adopted/u, 'an existing local host would not be reused')
})

await test('the local stop program reaches the same record on Windows', async () => {
	// The Windows half must carry the whole PowerShell program byte-for-byte:
	// nesting quotes through `cmd /c` is what broke an earlier remote launcher.
	const argv = connect.localHostArgv(remote.persistentStopProgram({}, 'windows'), 'win32')
	assert.equal(argv.command, 'powershell')
	assert.ok(argv.args.includes('-EncodedCommand'))
	const decoded = Buffer.from(argv.args.at(-1), 'base64').toString('utf16le')
	assert.match(decoded, /host\.json/u)
	assert.match(decoded, /HOST stopped/u)
})

await test('a host this process may not signal is still reported alive', () => {
	// A persistent host started by an ssh session runs under an elevated token, and
	// `process.kill(pid, 0)` against it throws EPERM. Reading that as dead made the
	// local tab disown a host the ensure had just adopted (2026-12-03).
	const denied = () => {
		const error = new Error('denied')
		error.code = 'EPERM'
		throw error
	}
	const gone = () => {
		const error = new Error('gone')
		error.code = 'ESRCH'
		throw error
	}
	assert.equal(connect.pidAlive(4242, denied), true, 'EPERM was read as dead')
	assert.equal(connect.pidAlive(4242, gone), false, 'a missing pid was read as alive')
	assert.equal(connect.pidAlive(4242, () => {}), true, 'a signalable pid was read as dead')
})

console.log(`\n${String(passes)} checks passed${failures.length === 0 ? '' : `, ${String(failures.length)} failed`}`)
if (failures.length > 0) process.exitCode = 1
