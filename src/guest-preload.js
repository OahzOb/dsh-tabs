'use strict'

/**
 * The folder chooser this desktop lends to the local Harness page.
 *
 * **Why the page needs one from here.** `add workspace` asks the Harness for a
 * directory chooser on the machine running it, which is exactly right when the
 * operator sits at that machine and wrong for one case this application creates
 * itself: a persistent host started from another logon session runs in Windows
 * **session 0**, and a window it opens there is invisible — measured 2026-12-07 on
 * a host adopted from an ssh-started launcher: the dialog existed, carried
 * `WS_VISIBLE`, was enabled, and waited for ever on a desktop nobody can see, so
 * the page's request never settled and the `+` looked dead. Adoption across logon
 * sessions is deliberate (see the README's cross-session rules), so the page needs
 * a chooser that does not depend on where the host happens to run.
 *
 * **Why this seam and not a patch of the page.** DSH's native picker asks a desktop
 * shell for exactly this object on the page's `globalThis`:
 *
 *     __DSH_DIRECTORY_PICKER__ = { pick: () => Promise<string | null> }
 *
 * and uses it instead of the Host's own dialog whenever it is present. It is the
 * documented way for a shell to answer that question, so nothing below depends on
 * the page's internals — if a future release stops reading the seam, the page keeps
 * working and simply falls back to the Host's chooser.
 *
 * **Only the local tab gets it.** A remote host's directory space is not this
 * machine's, so a path chosen in this dialog would name nothing there; the main
 * process decides which tab carries this preload (`snapshot`), and the renderer
 * only applies what it is told.
 *
 * The surface is deliberately one call wide, for the reason `preload.js` gives
 * about generic IPC: the page can ask for a folder and receive a path or `null`,
 * and it has no way to name a channel of its own.
 */

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('__DSH_DIRECTORY_PICKER__', {
	/**
	 * Open this window's folder chooser.
	 * @returns the chosen absolute path, or null when the operator cancels.
	 */
	pick: () => ipcRenderer.invoke('picker:chooseDirectory')
})
