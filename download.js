const AdmZip = require('adm-zip')
const fs = require('fs')
const path = require('path')
const dats = require('./dats.json')

// How many Redump downloads to run at once. Kept low to be polite to Redump.
const CONCURRENCY = 1

// Where Redump serves its datfiles and cue sheets.
const REDUMP_URL = 'https://redump.info'

// How long a Redump download is reused before it is fetched again. Redump adds
// dumps most days, so a day keeps repeated runs from refetching everything
// while a refresh still picks up the newest datfiles.
const MAX_AGE = 24 * 60 * 60 * 1000

module.exports = async function downloadAll(options = {}) {
	await redump(options)
}

/**
 * Extract the given zip file to the destination directory.
 */
function extractFile(source, dest) {
	console.log('Extracting ' + source)
	fs.mkdirSync(dest, {recursive: true})
	new AdmZip(source).extractAllTo(dest, true)
}

/**
 * Download and extract the DAT and cue sheets for a single Redump system.
 */
async function redumpDownload(element, {force = false} = {}) {
	const destDir = path.join(__dirname, 'input/redump', element)
	const partDir = destDir + '.part'
	const downloads = [
		// Cue sheets only exist for CD-based systems. For the others, Redump
		// responds with a 404 instead of a zip, which is fine to skip.
		{url: `${REDUMP_URL}/cues/${element}`, zipFile: 'cue.zip', optional: true},
		{url: `${REDUMP_URL}/datfile/${element}/serial,version`, zipFile: 'dat.zip'},
	]

	if (!force && isFresh(path.join(destDir, 'dat.zip'))) {
		return
	}
	console.log(`Downloading: ${element}`)

	// The system is fetched into a directory of its own, which replaces the
	// previous one only once everything arrived. Replacing it rather than
	// extracting over it matters: datfiles carry their date in the filename,
	// so the previous one would otherwise sit beside the new one, and both
	// would match the same pattern. Fetching it aside keeps the previous one
	// in place when Redump cannot be reached.
	fs.rmSync(partDir, {recursive: true, force: true})
	try {
		for (const {url, zipFile, optional} of downloads) {
			const file = path.join(partDir, zipFile)
			const found = await downloadFile(url, file, {optional})
			if (!found || !isZip(file)) {
				if (optional) {
					console.log(`No cue sheets for ${element}`)
					fs.rmSync(file, {force: true})
					continue
				}
				throw new Error(`Response is not a zip file for ${url}`)
			}
			extractFile(file, partDir)
		}
		fs.rmSync(destDir, {recursive: true, force: true})
		fs.renameSync(partDir, destDir)
	} finally {
		fs.rmSync(partDir, {recursive: true, force: true})
	}
}

/**
 * Whether the given download exists, and is recent enough to reuse.
 */
function isFresh(file) {
	try {
		return Date.now() - fs.statSync(file).mtimeMs < MAX_AGE
	} catch {
		return false
	}
}

/**
 * Check whether the given file starts with the zip magic bytes.
 */
function isZip(file) {
	const buffer = Buffer.alloc(2)
	const fd = fs.openSync(file, 'r')
	try {
		fs.readSync(fd, buffer, 0, 2, 0)
	} finally {
		fs.closeSync(fd)
	}
	return buffer.toString('latin1') === 'PK'
}

/**
 * The Redump systems the DATs are actually built from, taken from dats.json so
 * that the download list cannot drift away from the build. A hand-kept list
 * ended up fetching dozens of systems nothing ever read.
 */
function redumpSystems() {
	const systems = new Set()
	for (const datsInfo of Object.values(dats)) {
		if (datsInfo.disabled) {
			continue
		}
		for (const pattern of datsInfo.files || []) {
			const match = /^input\/redump\/([^/]+)\//.exec(pattern)
			if (match) {
				systems.add(match[1])
			}
		}
	}
	return [...systems].sort()
}

async function redump(options = {}) {
	const systems = redumpSystems()
	console.log(`Downloading Redump for ${systems.length} systems`)
	fs.mkdirSync(path.join(__dirname, 'input/redump'), {recursive: true})

	// Download a few systems at a time, and keep going when one fails.
	const queue = [...systems]
	const failures = []
	async function worker() {
		let element
		while ((element = queue.shift()) !== undefined) {
			try {
				await redumpDownload(element, options)
			} catch (err) {
				console.error(`Failed to download ${element}: ${err.message}`)
				failures.push(element)
			}
		}
	}
	await Promise.all(Array.from({length: CONCURRENCY}, worker))

	// A source being unreachable should not stop the DATs whose input files are
	// already on disk from rebuilding, so this is reported rather than thrown.
	// Whatever ends up without input shows up in the run summary.
	if (failures.length > 0) {
		console.error(`Failed to download from Redump: ${failures.join(', ')}`)
	}
}

/**
 * Download the given URL to the destination file.
 *
 * Returns false when an optional file is not found, rather than throwing.
 * Network errors, timeouts and 5xx/429 responses are retried a few times, so a
 * stalled connection cannot hang the run.
 */
async function downloadFile(url, dest, {optional = false, attempts = 3, timeout = 5 * 60 * 1000, delay = 5000} = {}) {
	fs.mkdirSync(path.dirname(dest), {recursive: true})
	for (let attempt = 1; ; attempt++) {
		try {
			// The signal also covers reading the body.
			const response = await fetch(url, {signal: AbortSignal.timeout(timeout)})
			if (optional && response.status === 404) {
				return false
			}
			if (!response.ok) {
				const err = new Error(`HTTP ${response.status} ${response.statusText} for ${url}`)
				// Other client errors will not go away by asking again.
				err.retry = response.status === 429 || response.status >= 500
				throw err
			}
			fs.writeFileSync(dest, Buffer.from(await response.arrayBuffer()))
			return true
		} catch (err) {
			if (err.retry === false || attempt >= attempts) {
				throw err
			}
			console.log(`Retrying ${url} after: ${err.message}`)
			await new Promise(resolve => setTimeout(resolve, delay))
		}
	}
}

module.exports.redumpSystems = redumpSystems
module.exports.downloadFile = downloadFile
module.exports.extractFile = extractFile
