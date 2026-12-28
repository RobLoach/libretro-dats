const fs = require('fs')
const path = require('path')
const {parseArgs} = require('util')
const pkg = require('./package')
const xml = require('xml2js').Parser()
// sort-keys is ESM only, so require() hands back the module rather than the
// function itself.
const sort = require('sort-keys').default
const unidecode = require('unidecode')
const sanitizeFilename = require('sanitize-filename')
const dats = require('./dats.json')
const countries = require('./countries.json')
const serials = require('./serials.json')
const download = require('./download')

/**
 * The command line options the build accepts.
 */
function getOptions(argv) {
	const {values} = parseArgs({
		args: argv,
		options: {
			// Build from the input files already on disk, without fetching any.
			'skip-download': {type: 'boolean', default: false},
			// Fetch the sources again, rather than reusing what was downloaded
			// on an earlier run within the last day.
			'force-download': {type: 'boolean', default: false}
		}
	})
	// parseArgs hands back a null-prototype object, which is awkward to work
	// with everywhere else.
	return {...values}
}

async function start(argv = process.argv.slice(2)) {
	const options = getOptions(argv)
	if (options['skip-download']) {
		console.log('Skipping the download, building from the input files on disk.')
	}
	else {
		await download({force: options['force-download']})
	}

	const missing = []
	const empty = []
	const failed = []
	const disabled = []
	let written = 0
	let unchanged = 0
	for (const [name, datsInfo] of Object.entries(dats)) {
		let result
		try {
			result = await processDat(datsInfo, name)
		}
		catch (err) {
			// A single unreadable or malformed source should not take the other
			// DATs down with it, so the failure is recorded and the build
			// carries on. The run still ends in a non-zero exit code.
			console.error(`FAILED ${name}: ${err.message}`)
			failed.push(name)
			continue
		}

		if (result.disabled) {
			disabled.push(name)
		}
		else if (result.files === 0) {
			missing.push(name)
		}
		else if (result.games === 0) {
			empty.push(name)
		}
		else {
			written++
			if (!result.changed) {
				unchanged++
			}
		}
	}

	reportRun(written, missing, empty, failed, disabled, unchanged)
	if (failed.length > 0) {
		process.exitCode = 1
	}
}

/**
 * Summarize the run. Individual DATs are skipped quietly amongst thousands of
 * lines of output, so a build with missing input otherwise looks just like a
 * successful one.
 */
function reportRun(written, missing, empty, failed = [], disabled = [], unchanged = 0) {
	const total = written + missing.length + empty.length + failed.length
	console.log(`\nBuilt ${written} of ${total} DATs.`)

	if (unchanged > 0) {
		console.log(`${written - unchanged} changed, ${unchanged} already up to date.`)
	}

	// Disabled DATs are turned off on purpose, so they are listed last, apart
	// from the ones that were meant to build and did not.
	const lists = [
		['Failed to build', failed],
		['No input files found for', missing],
		['No valid games found for', empty],
		['Skipped', disabled, 'disabled DATs']
	]
	for (const [label, names, noun = 'DATs'] of lists) {
		if (names.length > 0) {
			console.log(`\n${label} ${names.length} ${noun}:`)
			for (const name of names) {
				console.log(`\t${name}`)
			}
		}
	}

	// Nothing at all was built, so the input directory is missing rather than
	// any individual source being unavailable.
	if (written === 0) {
		throw new Error(failed.length > 0
			? `No DATs were built, and ${failed.length} failed to build. Check the errors above.`
			: 'No DATs were built. Are the input files in place?')
	}
}

if (require.main === module) {
	start().catch(function (err) {
		console.error(err)
		process.exitCode = 1
	})
}

/**
 * Substrings that invalidate a game entry entirely.
 */
const invalidSubstrings = [
	'[BIOS]',
	'[b]',
	'(Test Program)',
	' (Demo)',
	' (demo)',
	' (demo-',
	'(Program)',
	'- Program -',
	'Test Cartridge',
	'Super Nintendo Tester',
	'Version Data',
	'(System)'
]

/**
 * Patterns that invalidate a game entry entirely, for what a plain substring
 * cannot express.
 */
const invalidRegexps = [
	// Any beta, however it is numbered or named: "(Beta)", "(Beta 12)",
	// "(Beta Demo)". The parenthetical has to begin with it, which leaves the
	// publisher "(Betasoft)" alone, along with games actually called things
	// like "Beta Bloc" and discs released as "(Multiplayer Beta)".
	/\(Beta\b[^)]*\)/
]

/**
 * Title replacements, applied in order. An empty string removes the match.
 */
const titleReplacements = [
	['Games (Europe)\\', ''],
	['Games\\', ''],
	['Games (USA)\\', ''],
	['Games (Japan)\\', ''],
	['Games (cdi)\\', ''],
	['Games (elf)\\', ''],
	['MISSING\\', ''],
	['Samplers\\', ''],
	['Multimedia\\', ''],
	['(Sony Imagesoft)', ''],
	['(Sony)', ''],
	['(Sega)', ''],
	['(Riot)', ''],
	['(Bignet - Micronet)', ''],
	['(Bignet)', ''],
	['(Acclaim - Domark)', ''],
	['(Acclaim)', ''],
	['(Gametek)', ''],
	['(Good Deal Games)', ''],
	['(Good Deal Games - Stargate Films)', ''],
	['(Sega - Tec Toy)', ''],
	['(SIMS)', ''],
	['(Sims)', ''],
	['(Tecmo)', ''],
	['(Sensible Software - Sony)', ''],
	['(Taito)', ''],
	['(Infogrames)', ''],
	['(Interplay)', ''],
	['(Domark)', ''],
	['(Pony Canyon)', ''],
	['(Panasonic)', ''],
	['(LG)', ''],
	['(Yoshimoto Kogyo)', ''],
	['(Studio 3DO)', ''],
	['(GoldStar)', ''],
	['(Human)', ''],
	['(Bandai)', ''],
	['(Activision)', ''],
	['(Infomedia)', ''],
	['(RE)', ''],
	['(Data East - Sega)', ''],
	['(ReadySoft)', ''],
	['(Virgin)', ''],
	['(EA Sports)', ''],
	['(Electronic Arts)', ''],
	['(Digital Pictures)', ''],
	['(Good Deal Games - Oldergames)', ''],
	['(Victor)', ''],
	['(JVC)', ''],
	['(Wolf Team)', ''],
	['(Polydor K.K.)', ''],
	['(NTSC)', ''],
	[' (Mega Power)', ''],
	[' (SMW Hack)', ''],
	['Games - Unlicensed\\', ''],
	['Magazines\\', ''],
	['Applications (cdi)\\', ''],
	['Applications (elf)\\', ''],
	['Demos (cdi)\\', ''],
	['Demos (elf)\\', ''],
	[' (United States)', ' (USA)'],
	['(beta)', '(Beta)'],
	['(proto)', '(Proto)'],
	['[!]', ''],
	['[joystick]', ''],
	['Applications\\', ''],
	['&apos;', '\''],
	['[MIA] ', ''],
	[' (Track 1)', ''],
	[' (Made in Japan)', ''],
	[' (Aftermarket)', ''],
	[' (Unl)', ''],
	['Battletech - A Game of Armored Combat', 'BattleTech - A Game of Armored Combat'] // https://github.com/libretro/libretro-database/pull/1735
]

/**
 * Unclear TOSEC date indications, with the optional publisher that follows.
 */
const tosecDateRegexp = /\((?:19|20)(?:xx|\dx)\)(\([^()]*\))?/g

/**
 * Parentheticals that sit where a TOSEC publisher would, but are a flag rather
 * than a publisher.
 *
 * TOSEC's publisher field is positional and mandatory, so whatever follows the
 * release date is almost always the publisher and gets dropped with the date.
 * A handful of titles put a flag there instead, and dropping those loses real
 * information — a multi-disk set whose "(Disk 1 of 2)" is eaten has all its
 * disks collapse into one name.
 *
 * This list stays deliberately narrow. Anything looser swallows the publisher
 * abbreviations that fill the same slot: across the TOSEC and No-Intro inputs,
 * matching any two-letter code here would keep "(CP)", "(EA)" and 3,000 other
 * publishers in the titles to rescue 35 genuine flags.
 */
const datFlagRegexp = /^(?:Rev [\w.]+|RE\d|Proto|Beta(?: \d+)?|Demo|Sample|M\d+|(?:Dis[ck]|Tape|Track|Side) \d+(?: of \d+)?)$/

/**
 * Drop the publisher TOSEC places right after a release date, keeping whatever
 * is in that spot when it turns out to be a flag instead.
 */
function keepDatFlag(trailing) {
	if (!trailing) {
		return ''
	}
	return datFlagRegexp.test(trailing.slice(1, -1)) ? trailing : ''
}

/**
 * The publisher TOSEC places right after a release date, or null when that
 * spot is empty, holds a flag, or is TOSEC's "(-)" for an unknown publisher.
 *
 * TOSEC separates co-publishers with " - ", which become " / " like every other
 * multi-valued DAT field: "Tengen - Domark" becomes "Tengen / Domark".
 */
function datPublisher(trailing) {
	if (!trailing || keepDatFlag(trailing)) {
		return null
	}
	const publisher = trailing.slice(1, -1).replaceAll('"', '\'').trim()
		.split(' - ').join(' / ')
	return publisher && publisher !== '-' ? publisher : null
}

/**
 * ISO country codes used by TOSEC, mapped to the region names No-Intro uses.
 * (NP) is left out, as it conflicts with the (NP) flag.
 */
const countryNames = {
	AE: 'United Arab Emirates',
	AL: 'Albania',
	AS: 'Asia',
	AT: 'Austria',
	AU: 'Australia',
	BA: 'Bosnia and Herzegovina',
	BE: 'Belgium',
	BG: 'Bulgaria',
	BR: 'Brazil',
	BY: 'Belarus',
	CA: 'Canada',
	CH: 'Switzerland',
	CL: 'Chile',
	CN: 'China',
	CS: 'Serbia and Montenegro',
	CY: 'Cyprus',
	CZ: 'Czech Republic',
	DE: 'Germany',
	DK: 'Denmark',
	EE: 'Estonia',
	EG: 'Egypt',
	ES: 'Spain',
	EU: 'Europe',
	FI: 'Finland',
	FR: 'France',
	GB: 'United Kingdom',
	GR: 'Greece',
	HK: 'Hong Kong',
	HR: 'Croatia',
	HU: 'Hungary',
	ID: 'Indonesia',
	IE: 'Ireland',
	IL: 'Israel',
	IN: 'India',
	IR: 'Iran',
	IS: 'Iceland',
	IT: 'Italy',
	JO: 'Jordan',
	JP: 'Japan',
	KR: 'Korea',
	LT: 'Lithuania',
	LU: 'Luxembourg',
	LV: 'Latvia',
	MN: 'Mongolia',
	MX: 'Mexico',
	MY: 'Malaysia',
	NL: 'Netherlands',
	NO: 'Norway',
	NZ: 'New Zealand',
	OM: 'Oman',
	PE: 'Peru',
	PH: 'Philippines',
	PL: 'Poland',
	PT: 'Portugal',
	QA: 'Qatar',
	RO: 'Romania',
	RU: 'Russia',
	SE: 'Sweden',
	SG: 'Singapore',
	SI: 'Slovenia',
	SK: 'Slovakia',
	TH: 'Thailand',
	TR: 'Turkey',
	TW: 'Taiwan',
	UA: 'Ukraine',
	US: 'USA',
	VN: 'Vietnam',
	YU: 'Yugoslavia',
	ZA: 'South Africa'
}

/**
 * Regions No-Intro lists first, in order. Remaining regions sort alphabetically.
 */
const regionOrder = ['Japan', 'USA', 'Europe']

/**
 * TOSEC language codes, mapped to the region the language implies. English is
 * simply dropped, like No-Intro does.
 */
const languageCountries = {
	bg: 'Bulgaria',
	cs: 'Czech Republic',
	da: 'Denmark',
	de: 'Germany',
	el: 'Greece',
	es: 'Spain',
	fi: 'Finland',
	fr: 'France',
	hr: 'Croatia',
	hu: 'Hungary',
	it: 'Italy',
	ja: 'Japan',
	ko: 'Korea',
	nl: 'Netherlands',
	no: 'Norway',
	pl: 'Poland',
	pt: 'Portugal',
	ro: 'Romania',
	ru: 'Russia',
	sk: 'Slovakia',
	sl: 'Slovenia',
	sv: 'Sweden',
	tr: 'Turkey',
	zh: 'China'
}

/**
 * Language codes from No-Intro "(En,Fr)", Redump and TOSEC "(de-fr)" titles,
 * lowercased, mapped to the language names written to the DAT.
 */
const languageNames = {
	ar: 'Arabic',
	bg: 'Bulgarian',
	ca: 'Catalan',
	cs: 'Czech',
	cy: 'Welsh',
	da: 'Danish',
	de: 'German',
	el: 'Greek',
	en: 'English',
	'en-gb': 'English',
	'en-us': 'English',
	eo: 'Esperanto',
	es: 'Spanish',
	et: 'Estonian',
	eu: 'Basque',
	fa: 'Persian',
	fi: 'Finnish',
	fr: 'French',
	ga: 'Irish',
	gd: 'Gaelic',
	he: 'Hebrew',
	hi: 'Hindi',
	hr: 'Croatian',
	hu: 'Hungarian',
	id: 'Indonesian',
	is: 'Icelandic',
	it: 'Italian',
	ja: 'Japanese',
	ko: 'Korean',
	la: 'Latin',
	lt: 'Lithuanian',
	lv: 'Latvian',
	ms: 'Malay',
	nl: 'Dutch',
	no: 'Norwegian',
	pl: 'Polish',
	pt: 'Portuguese',
	'pt-br': 'Portuguese',
	ro: 'Romanian',
	ru: 'Russian',
	sk: 'Slovak',
	sl: 'Slovenian',
	sr: 'Serbian',
	sv: 'Swedish',
	th: 'Thai',
	tr: 'Turkish',
	uk: 'Ukrainian',
	vi: 'Vietnamese',
	zh: 'Chinese',
	'zh-hans': 'Chinese',
	'zh-hant': 'Chinese'
}

/**
 * Final title cleanups, applied after the date handling.
 */
const revisionReplacements = [
	['(RE1)', '(Rev 1)'],
	['(RE2)', '(Rev 2)'],
	['(RE3)', '(Rev 3)'],
	['(RE4)', '(Rev 4)'],
	['(RE5)', '(Rev 5)'],
	['(RE6)', '(Rev 6)'],
	[')(', ') (']
]

/**
 * An "(Alt)" or "(Alt n)" tag anywhere in a title.
 *
 * Alternate dumps of a game are named for the game itself. Matching goes by
 * CRC and serial, so the tag only ever showed up in playlist labels, where it
 * also kept the thumbnail lookup from finding the game.
 */
const altRegexp = / ?\(Alt(?: \d+)?\)/g

/**
 * TOSEC's alternate dump flag, "[a]" or numbered like "[a12]", which is dropped
 * for the same reason. Flags that describe the alternate, like "[a cracktro]",
 * are kept.
 */
const tosecAltRegexp = /\[a\d*\]/g

/**
 * Serials that should be treated as if there is no serial at all.
 */
const ignoreSerials = [
	'1',
	'n/a',
	'N/A',
	'!none'
]

/**
 * ROM files that are never the game itself, so are skipped when choosing the
 * ROM to use.
 */
const ignoredRomNames = [
	// PlayStation license files. They identify the license rather than the
	// game, so no file scanned can match them, and 15,688 of the 17,092 Vita
	// PSN entries were a work.bin.
	'work',
	'work.bin'
]
const ignoredRomExtensions = [
	// PlayStation license files, as above.
	'.rap',
	'.txt',
	// Save data shipped beside the ROM, so the ROM is the one picked:
	// https://github.com/RobLoach/libretro-dats/issues/47
	'.sav',
	'.snd',
	'.cg1',
	'.eg1',
	'.mg1',
	// Epoch Cassette Vision's bin777 is the more important file.
	'.ptn777'
]

/**
 * Verifies whether or not the entry is valid to be added to the DAT.
 */
function validEntry(gameName) {
	// Invalidate some of the entries.
	for (const substr of invalidSubstrings) {
		if (gameName.includes(substr)) {
			return false
		}
	}

	for (const regexp of invalidRegexps) {
		if (regexp.test(gameName)) {
			return false
		}
	}

	// The serial conflicts with Sonic Adventure 2
	// https://github.com/libretro/libretro-database/issues/1444
	if (gameName.includes('Phantasy Star Online') && gameName.includes('(Rev B)')) {
		return false
	}

	return true
}

/**
 * The filename the ROM is written out under, which must be a valid filename.
 */
function romFilename(rom) {
	return sanitizeFilename(path.basename(unidecode(rom.name)))
}

/**
 * Verifies whether or not the ROM itself belongs in the DAT.
 */
function validRom(rom) {
	// Skip any .sav files.
	return path.extname(romFilename(rom)).toLowerCase() != '.sav'
}

/**
 * Find all files matching the given glob patterns, in pattern order.
 */
async function globAll(patterns) {
	const files = []
	for (const pattern of patterns) {
		const matches = await Array.fromAsync(fs.promises.glob(pattern))
		files.push(...matches.sort())
	}
	return files
}

/**
 * Act on a DAT file.
 */
async function processDat(datsInfo, name) {
	// Entries are turned off without losing their file patterns, so a disabled
	// DAT reports as such rather than looking like its input went missing.
	if (datsInfo.disabled) {
		console.log('DISABLED', name, `(${datsInfo.disabled})`)
		return {files: 0, games: 0, disabled: true}
	}

	// Retrieve all associated files for the DAT.
	const files = await globAll(datsInfo.files || [])
	if (files.length === 0) {
		console.log('EMPTY', name)
		return {files: 0, games: 0}
	}

	// Loop through each given XML file associated with the DAT.
	const results = []
	for (const file of files) {
		results.push(await processXml(file))
	}

	// Loop through the results and build a game database.
	const games = collectGames(results, name)
	const count = Object.values(games).reduce((total, entries) => total + entries.length, 0)
	if (count === 0) {
		return {files: files.length, games: 0}
	}

	let output = getHeader(name, pkg, getExtensions(games))

	// Loop through the sorted games database, and output the rom.
	for (const game of Object.keys(sort(games))) {
		for (const {rom, clean} of games[game]) {
			output += getGameEntry(game, clean, rom)
		}
	}

	// Save the new DAT file.
	const changed = await writeDat(`${name}.dat`, output)
	return {files: files.length, games: count, changed}
}

/**
 * The DAT contents, without the header's version line.
 */
function withoutVersion(dat) {
	return dat.replace(/^\tversion ".*"\n/m, '')
}

/**
 * Write a built DAT, and report whether it actually changed anything.
 *
 * The header carries the date the DAT was built, so writing unconditionally
 * rewrites all of them on any day the build is run, and the handful of real
 * changes are lost among a hundred-odd version bumps in the review.
 */
async function writeDat(file, output) {
	let existing
	try {
		existing = await fs.promises.readFile(file, {encoding: 'utf8'})
	}
	catch (err) {
		if (err.code !== 'ENOENT') {
			throw err
		}
	}

	if (existing !== undefined && withoutVersion(existing) === withoutVersion(output)) {
		return false
	}

	await fs.promises.writeFile(file, output)
	return true
}

/**
 * Build the game database for a DAT: the games written out under each name,
 * in the order they were found.
 *
 * The titles are cleaned up before they are used as keys. Cleaning strips
 * release dates and publishers, so entries that look distinct in the source
 * ("Title (1991)(Ocean)" and "Title (1993)(Ocean)") can still collapse into
 * the same name, and both are written out under it.
 *
 * Overrides map a cleaned title to the serial it should have instead, and
 * default to the DAT's entry in serials.json.
 */
function collectGames(results, name, overrides = serials[name] || {}) {
	const games = {}
	for (const result of results) {
		for (const game in result) {
			const source = result[game]
			if (!validEntry(source.title) || !validRom(source)) {
				continue
			}

			const clean = cleanGameName(source.title, name)

			// The title is checked again once it has been cleaned. TOSEC writes
			// "(beta)" lowercase and without the space the filter looks for, so
			// those entries only become recognizable after normalizing, and 728
			// of them were reaching the DATs.
			if (!validEntry(clean.title)) {
				continue
			}

			// The source has the serial wrong for some games, so serials.json
			// replaces it by the game's cleaned title.
			const entry = Object.hasOwn(overrides, clean.title)
				? {...source, serial: overrides[clean.title]}
				: source

			// Games that share a name are all kept under it, other than entries
			// identical to one already there.
			const entries = games[clean.title] ??= []
			if (!entries.some((game) => sameEntry(game.rom, entry))) {
				entries.push({rom: entry, clean})
			}
		}
	}
	return dropReprintSerials(games)
}

/**
 * Drop the serials of later prints, like "SLES-52956#2", when a disc has the
 * same one without the number. The last game with a serial is the one it's
 * matched to, so sharing it would name the original after the later print.
 */
function dropReprintSerials(games) {
	const entries = Object.values(games).flat()
	const isReprint = (serial) => reprintMarker.test(serial)
	const originals = new Set(entries.flatMap(({rom}) => splitSerials(rom.serial))
		.filter((serial) => !isReprint(serial)).map(cleanSerial))

	for (const entry of entries) {
		const serials = splitSerials(entry.rom.serial)
		if (serials.some(isReprint)) {
			const kept = serials.filter((serial) => !isReprint(serial) || !originals.has(cleanSerial(serial)))
			entry.rom = {...entry.rom, serial: kept.join(', ')}
		}
	}
	return games
}

/**
 * Split the serials of a game. A comma always separates them, but a slash only
 * does with spaces around it, as unspaced slashes are part of the serial, like
 * "SLES-52046/P/GER".
 */
function splitSerials(serial) {
	return serial ? serial.split(/\s*,\s*|\s+\/\s+/) : []
}

/**
 * The distinct file extensions the given games use, in alphabetical order.
 *
 * Entries without an extension are left out, rather than contributing an empty
 * entry to the list. So is whatever follows a dot that ends a title rather
 * than starts an extension, such as "1 (2016-06-15)(E-122-Psi)" from a
 * version number, or " - Spoonman" from a DLC track list. Numeric extensions
 * stay, since VIC-20 and Intellivision name ROMs after their load address.
 */
function getExtensions(games) {
	const extensions = new Set()
	for (const game of Object.values(games).flat()) {
		const extension = path.extname(romFilename(game.rom)).slice(1).toLowerCase()
		if (/^[^\s()[\]{},]{1,10}$/.test(extension)) {
			extensions.add(extension)
		}
	}
	return [...extensions].sort()
}

/**
 * Construct a header for a DAT file.
 */
function getHeader(name, pkg, extensions = []) {
	const now = new Date()
	const version = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`
	let header = `clrmamepro (
	name "${path.basename(name)}"
	description "${path.basename(name)}"
	version "${version}"\n`
	if (extensions.length > 0) {
		header += `\textensions "${extensions.join('|')}"\n`
	}
	header += `	homepage "${pkg.homepage}"
)\n`
	return header
}

/**
 * Whether the DAT is built from TOSEC, which is the only source that puts
 * two-letter country and language codes in its titles.
 *
 * No-Intro and Redump use that same spot for platform and dumper tags, where
 * "Donkey Kong (USA) (GB) (Virtual Console)" means Game Boy rather than the
 * United Kingdom, so the codes are only translated for TOSEC.
 */
function isTosec(name) {
	return name.includes('/tosec/')
}

/**
 * Whether the DAT is built from Redump, whose disc titles carry pressing tags.
 */
function isRedump(name) {
	return name.includes('/redump/')
}

/**
 * Redump pressing tags: the ring code of the master disc, like "(2M)",
 * "(8S, 12S)" or "(5R, 6R)", and the reprint markers of the mastering code,
 * "(R)" and "(R2)". They tell apart pressings of the same game version, which
 * share a name, while revisions like "(Rev A)" stay.
 */
const pressingRegexp = / \((?:\d+[A-Z](?:, \d+[A-Z])*|R\d?)\)/g

/**
 * Convert TOSEC country codes to No-Intro region names, including combined
 * codes: "(JP)" becomes "(Japan)", and "(EU-US)" becomes "(USA, Europe)".
 */
function normalizeCountries(gameName) {
	return gameName.replace(/\(([A-Z]{2}(?:-[A-Z]{2})*)\)/g, function (match, combined) {
		const codes = combined.split('-')
		if (!codes.every((code) => code in countryNames)) {
			return match
		}
		const rank = (region) => {
			const index = regionOrder.indexOf(region)
			return index === -1 ? regionOrder.length : index
		}
		const regions = codes.map((code) => countryNames[code])
			.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
		return '(' + regions.join(', ') + ')'
	})
}

/**
 * Convert TOSEC language codes: plain English is dropped, a single language
 * becomes the region it implies, and combined codes become No-Intro language
 * lists: "(en)" is removed, "(de)" becomes "(Germany)", and "(en-ja)" becomes
 * "(En,Ja)".
 */
function normalizeLanguages(gameName) {
	return gameName.replace(/\(([a-z]{2}(?:-[a-z]{2})*)\)/g, function (match, combined) {
		const codes = combined.split('-')
		if (!codes.every((code) => code === 'en' || code in languageCountries)) {
			return match
		}
		if (codes.length === 1) {
			return codes[0] === 'en' ? '' : '(' + languageCountries[codes[0]] + ')'
		}
		return '(' + codes.map((code) => code.charAt(0).toUpperCase() + code.slice(1)).join(',') + ')'
	})
}

/**
 * Clean up a game title, and pull the release date and publisher out of it.
 *
 * Returns the cleaned title, the release parameters the date and TOSEC
 * publisher produced, and the original title, which the region and
 * enhancement detection still look at.
 */
function cleanGameName(game, name) {
	// Replace Unicode characters, and trim the title. A double quote would end
	// the title early in the DAT, and unidecode turns curly quotes into them,
	// so they become single quotes like they do in the publisher.
	let gameName = unidecode(game).replaceAll('"', '\'').trim()

	// Remove the " of y" in " (Disc x of y)"
	const diskRegexp = /\(((Tape|Dis[ck]) \d{1,2}) of \d{1,2}\)/
	if (diskRegexp.test(gameName)) {
		gameName = gameName.replace(diskRegexp, '($1)')
	}

	// Parse release date and remove from title, along with the publisher that
	// TOSEC places right after it: "Title (1991)(Ocean)(JP)" keeps the year
	// and publisher, and continues as "Title (JP)".
	let releaseParams = ''
	let publisher = null
	const dateRegexp = /\((\d{4})-?(\d{0,2})-?(\d{0,2})\)(\([^()]*\))?/
	const dateArray = dateRegexp.exec(gameName)
	if (dateArray !== null) {
		const year = parseInt(dateArray[1])
		if (year > 1950 && year <= new Date().getFullYear()) {
			releaseParams += `\n\treleaseyear "${dateArray[1]}"`
			if (dateArray[2] !== '' && parseInt(dateArray[2]) > 0 && parseInt(dateArray[2]) < 13) {
				releaseParams += `\n\treleasemonth "${dateArray[2]}"`
				if (dateArray[3] !== '' && parseInt(dateArray[3]) > 0 && parseInt(dateArray[3]) < 32) {
					releaseParams += `\n\treleaseday "${dateArray[3]}"`
				}
			}
			publisher = datPublisher(dateArray[4])
			// A function keeps the flag from being read as a $ replacement.
			gameName = gameName.replace(dateRegexp, () => keepDatFlag(dateArray[4]))
		}
	}

	// Remove unclear TOSEC date indications, and the publisher after them.
	gameName = gameName.replace(tosecDateRegexp, function (match, trailing) {
		publisher ??= datPublisher(trailing)
		return keepDatFlag(trailing)
	})
	if (publisher) {
		releaseParams += `\n\tpublisher "${publisher}"`
	}

	// Clean the name some more.
	for (const [from, to] of titleReplacements) {
		gameName = gameName.replaceAll(from, to)
	}

	// Turn TOSEC country and language codes into No-Intro style names.
	if (isTosec(name)) {
		gameName = normalizeCountries(gameName)
		gameName = normalizeLanguages(gameName)
	}

	// Remove Redump pressing tags like "(2M)" and "(R)".
	if (isRedump(name)) {
		gameName = gameName.replace(pressingRegexp, '')
	}

	// Remove TOSEC multi-language counters like "(M3)".
	gameName = gameName.replace(/\(M\d\)/g, '')

	// Remove hardware tags like "(SGB Enhanced)" and "(GB Compatible)". The
	// enhancement_hw and tags fields still read them from the original title.
	gameName = dropTags(gameName, hardwareTags)

	// Final cleanups: revisions, parenthesis spacing and whitespace collapsing.
	for (const [from, to] of revisionReplacements) {
		gameName = gameName.replaceAll(from, to)
	}
	gameName = gameName.replace(altRegexp, '')
		.replace(tosecAltRegexp, '')
		.replace(/ {2,}/g, ' ')
		.replace(/\(([^()]+)\) \(\1\)/g, '($1)')
		.trim()

	// Protect against #### - Game Name (Country) -- Remove the prefixing numbers.
	// Game Boy Advance only does this numbering?
	if (name.includes('Game Boy Advance') || name.includes('Nintendo DS')) {
		if (/^[0-9xyz][0-9][0-9][0-9] - /.test(gameName)) {
			gameName = gameName.substring(7)
		}
	}

	return {raw: game, title: gameName, releaseParams}
}

/**
 * Title tags naming hardware a game is enhanced by or requires, and the
 * enhancement_hw value each gives. A tag can list several, as in
 * "(SGB Enhanced, GB Compatible)" or "(CGB+SGB Enhanced)".
 *
 * Amiga's "(AGA)" means the game needs the AGA chipset. "(OCS-AGA)" and the
 * like mean it runs on any of them, so only the bare tag counts.
 */
const enhancementTags = [
	[/^(?:\w+\+)?SGB Enhanced$/, 'Super Game Boy'],
	[/^NDSi Enhanced$/, 'Nintendo DSi'],
	[/^AGA$/, 'AGA']
]

/**
 * Title tags that only name the hardware a game is enhanced by or runs on.
 * enhancement_hw keeps the first two, and the tags field the compatible ones.
 */
const compatibleTags = /^(?:GB|WS) Compatible$/
const hardwareTags = new RegExp(`^(?:CGB\\+)?SGB Enhanced$|^NDSi Enhanced$|${compatibleTags.source}`)

/**
 * Drop the tag parts matching the pattern, and any tag left empty by it.
 */
function dropTags(title, pattern) {
	return title.replace(/\(([^()]+)\)/g, function (match, tag) {
		const parts = tag.split(', ').filter((part) => !pattern.test(part))
		return parts.length > 0 ? `(${parts.join(', ')})` : ''
	})
}

/**
 * The compatibility tags in a title, like "GB Compatible" for a Game Boy Color
 * game that also runs on the original Game Boy, or null when there are none.
 */
function getTags(title) {
	const tags = []
	for (const [, tag] of title.matchAll(/\(([^()]+)\)/g)) {
		tags.push(...tag.split(', ').filter((part) => compatibleTags.test(part)))
	}
	return tags.length > 0 ? tags : null
}

/**
 * The enhancement hardware a title's tags name, or null when there is none.
 */
function getEnhancementHw(title) {
	for (const [, tag] of title.matchAll(/\(([^()]+)\)/g)) {
		for (const part of tag.split(', ')) {
			for (const [pattern, hardware] of enhancementTags) {
				if (pattern.test(part)) {
					return hardware
				}
			}
		}
	}
	return null
}

/**
 * Find the regions in the first parenthesised group that starts with a known
 * country, keeping every region from groups like "(USA, Europe)".
 */
function getRegions(title) {
	for (const [, group] of title.matchAll(/\(([^()]+)\)/g)) {
		const regions = []
		for (const part of group.split(', ')) {
			if (!countries.includes(part)) {
				break
			}
			regions.push(part)
		}
		if (regions.length > 0) {
			return regions
		}
	}
	return null
}

/**
 * The language names for a list of codes, or null unless every code is known.
 * Uppercase codes like "(DE)" are TOSEC countries, so they are not languages.
 */
function languagesFor(codes) {
	if (!codes.every((code) => code !== code.toUpperCase() && code.toLowerCase() in languageNames)) {
		return null
	}
	return [...new Set(codes.map((code) => languageNames[code.toLowerCase()]))]
}

/**
 * Find the languages a title lists, from TOSEC translations like "[tr ru]",
 * or the first group made only of language codes: No-Intro's "(En,Fr,De)",
 * or TOSEC's "(en)" and "(de-fr)".
 */
function getLanguages(title) {
	for (const [, flag] of title.matchAll(/\[tr ([^\] ]+)/g)) {
		// Keeps "de" from "[tr de-partial]".
		const languages = languagesFor(flag.split('-').filter((code) => code.toLowerCase() in languageNames))
		if (languages && languages.length > 0) {
			return languages
		}
	}
	for (const [, group] of title.matchAll(/\(([^()]+)\)/g)) {
		// TOSEC joins codes with hyphens, where "(fr-ca)" is French and Catalan.
		const codes = /^[a-z]{2}(?:-[a-z]{2})+$/.test(group) ? group.split('-') : group.split(',')
		const languages = languagesFor(codes)
		if (languages) {
			return languages
		}
	}
	return null
}

/**
 * Construct a game entry for a DAT file, under the given name.
 */
function getGameEntry(gameName, clean, rom) {
	let extraParams = clean.releaseParams
	const gameFile = romFilename(rom)

	let gameParams = `name "${gameFile}"`
	if (rom.size) {
		gameParams += ` size ${rom.size}`
	}
	if (rom.crc) {
		gameParams += ` crc ${rom.crc.toUpperCase()}`
	}
	if (rom.md5) {
		gameParams += ` md5 ${rom.md5.toUpperCase()}`
	}
	if (rom.sha1) {
		gameParams += ` sha1 ${rom.sha1.toUpperCase()}`
	}

	const regions = getRegions(clean.raw) || getRegions(gameName)
	if (regions) {
		extraParams += `\n\tregion "${regions.join(' / ')}"`
	}

	const languages = getLanguages(clean.raw)
	if (languages) {
		extraParams += `\n\tlanguage "${languages.join(' / ')}"`
	}

	const enhancementHw = getEnhancementHw(clean.raw)
	if (enhancementHw) {
		extraParams += `\n\tenhancement_hw "${enhancementHw}"`
	}

	const tags = getTags(clean.raw)
	if (tags) {
		extraParams += `\n\ttags "${tags.join(' / ')}"`
	}

	// Handle when there's a serial.
	if (rom.serial && !ignoreSerials.includes(rom.serial.trim())) {
		// Multiple serials are split into multiple games.
		const serials = splitSerials(rom.serial)
		let output = ''
		for (let serial of serials) {
			let ogParams = extraParams
			serial = cleanSerial(serial)
			if (serial) {
				const discNumber = grabDiscNumber(gameName)
				if (discNumber !== false && !hasDiscIndex(serial, discNumber)) {

					output += `\ngame (
	name "${gameName}"${ogParams}
	serial "${serial}"
	rom ( ${gameParams} serial "${serial}" )
)`

					serial = serial + '-' + (discNumber - 1).toString()
				}
				ogParams += `\n\tserial "${serial}"`
				output += `\ngame (
	name "${gameName}"${ogParams}
	rom ( ${gameParams} serial "${serial}" )
)`
			}
		}
		return output
	}

	return `\ngame (
	name "${gameName}"${extraParams}
	rom ( ${gameParams} )
)`
}

/**
 * Determine whether two game entries describe the same ROM.
 *
 * The CRC decides when both have one. Alternate dumps of a disc share its
 * serial but not its CRC, and each needs its own entry to be matched.
 */
function sameEntry(a, b) {
	if (a.crc && b.crc) {
		return a.crc === b.crc
	}
	return Boolean(a.serial && a.serial === b.serial)
}

/**
 * Grab the disc number from a game name, or false when there is none.
 *
 * Tapes and sides count as discs too: "(Tape 2)" is 2, and "(Side B)" or
 * "(Side 2)" is 2. A disc or tape number wins over the side it carries, as
 * in "(Disk 1 Side B)".
 */
function grabDiscNumber(gameName) {
	const match = /\((?:Dis[ck]|Tape) (\d+)/.exec(gameName) || /\(Side #?(\d+)\b/.exec(gameName)
	if (match) {
		return parseInt(match[1])
	}
	const side = /\(Side ([A-Z])\b/.exec(gameName)
	if (side) {
		return side[1].charCodeAt(0) - 64
	}
	return false
}

/**
 * Whether a serial already carries the disc's index, the way Redump writes
 * GameCube and Wii serials: "DL-DOL-G4BE-1-USA" and "RVL-S6TJ-0-JPN-B0" are
 * second and first discs. Suffixing those again only makes a serial nothing
 * would ever match.
 */
function hasDiscIndex(serial, discNumber) {
	const match = /^(?:DL-DOL|RVL)-[A-Z0-9]{4}-(\d+)-[A-Z]{3}\b/.exec(serial)
	return match !== null && parseInt(match[1]) === discNumber - 1
}

/**
 * The number Redump marks a later print of a disc with, like "SLES-52956#2" or
 * "SLES-00119 #2", as opposed to a longer one like "Part #903075".
 */
const reprintMarker = /\s*#\d\s*$/

/**
 * Clean up a serial number.
 */
function cleanSerial(serial) {
	if (!serial) {
		return ''
	}
	let output = serial
		.trim()
		.replace(reprintMarker, '')
		.replaceAll(' ', '-')
		.replaceAll('#', '')
		// A quote would end the DAT's quoted string early.
		.replaceAll('"', '')
	if (output.charAt(0) == '-') {
		output = output.substring(1)
	}
	return output.trim()
}

/**
 * Process the given XML file.
 */
async function processXml(filepath) {
	if ((await fs.promises.lstat(filepath)).isDirectory()) {
		return {}
	}

	// Read in the file asyncronously.
	const data = await fs.promises.readFile(filepath, {encoding: 'utf8'})

	// Convert the string to a JSON object.
	console.log(filepath)
	let dat
	try {
		dat = await xml.parseStringPromise(data)
	}
	catch (err) {
		// The parser only reports where in the document it gave up, so the file
		// it was reading is worth saying out loud.
		throw new Error(`Could not parse ${filepath}: ${err.message}`)
	}

	// Convert the JSON object to a Games array.
	return getGamesFromXml(filepath, dat)
}

/**
 * The first value of an XML field. xml2js hands every one back as an array.
 */
function xmlValue(value) {
	return Array.isArray(value) ? value[0] : value
}

/**
 * Whether the DAT marks the game as a BIOS, through MAME's isbios attribute or
 * a No-Intro/Redump category. Categories with attributes parse to {_: text}.
 */
function isBios(game) {
	if (game['$']?.isbios === 'yes') {
		return true
	}
	const categories = [].concat(game.category || [])
	return categories.some((category) => String(category?._ ?? category).trim().toLowerCase() === 'bios')
}

/**
 * The name a DAT gives itself in its header, for logging. The header is
 * optional, so this falls back to the file path.
 */
function datName(header, filepath) {
	return xmlValue(xmlValue(header.header)?.name) || filepath
}

/**
 * Convert an XML dat object to a games array.
 */
function getGamesFromXml(filepath, dat) {
	const dir = path.dirname(filepath)
	const out = {}
	const root = 'datafile' in dat ? dat.datafile : dat.dat
	if (root === undefined) {
		throw new Error(`Unrecognized DAT in ${filepath}: expected a <datafile> or <dat> root element, found <${Object.keys(dat).join('>, <')}>`)
	}

	// An empty <datafile/> parses to a string rather than an object, so there is
	// nothing to read games out of.
	const header = typeof root === 'object' && root !== null ? root : null
	if (!header) {
		console.log('No Games Found: ', filepath)
		return {}
	}

	let games = header.machine || header.game || null
	// Find the games array.
	if (!games) {
		if (xmlValue(header.games)?.game) {
			games = xmlValue(header.games).game
		}
		else {
			console.log('No Games Found: ', datName(header, filepath))
			return {}
		}
	}

	// Loop through each game.
	games.forEach(function (game, i) {
		// BIOS files are not games, whatever their name says.
		if (isBios(game)) {
			return
		}

		// Set up the entries to watch for.
		let title = null
		let largestData = 0
		let dataTracks = []
		let finalPrimary = null
		let finalBin = null
		let finalIso = null
		let finalImg = null
		let finalEntry = null

		// Find all the entries.
		if (game.rom) {
			if (game.title) {
				title = xmlValue(game.title)
			}
			else if (game['$'] && game['$'].name) {
				title = game['$'].name
			}
			else if (xmlValue(game.description)) {
				title = xmlValue(game.description)
			}
			else if (xmlValue(game.rom)['$']) {
				title = path.basename(xmlValue(game.rom)['$'].name)
			}
			else {
				throw new Error(`Could not find title in ${filepath} for game ${i}: ${JSON.stringify(game)}`)
			}

			// Read the cue and gdi files first, so tracks listed before them
			// are still seen as data tracks.
			for (const entry of game.rom) {
				const name = entry['$'].name
				if (name.toLowerCase().endsWith('.cue')) {
					dataTracks.push(...cueDataTracks(path.join(dir, name)))
				}
				else if (name.toLowerCase().endsWith('.gdi')) {
					dataTracks.push(...gdiDataTracks(path.join(dir, name)))
				}
			}

			for (const entry of game.rom) {
				const rom = entry['$']
				const lowerCaseName = rom.name.toLowerCase()
				const extname = path.extname(lowerCaseName)
				if (lowerCaseName.endsWith('.cue') || lowerCaseName.endsWith('.gdi')) {
					// Already read above.
				}
				else if (dataTracks.includes(rom.name) && Number(rom.size) > largestData) {
					finalPrimary = rom
					largestData = Number(rom.size)
				}
				else if (ignoredRomNames.includes(path.basename(lowerCaseName)) || ignoredRomExtensions.includes(extname)) {
					// Not the game itself.
				}
				else if (lowerCaseName.endsWith('.bin') && !finalBin) {
					finalBin = rom
				}
				else if (lowerCaseName.endsWith('.iso') && !finalIso) {
					finalIso = rom
				}
				else if (lowerCaseName.endsWith('.img') && !finalImg) {
					finalImg = rom
				}
				else {
					finalEntry = rom
				}
			}
		}
		else {
			// Nothing in the entry describes a ROM, so there is nothing to add.
			console.log(`No ROM entries for game ${i} in ${filepath}:`, game['$'] || game)
			return
		}

		// Choose which entry to use.
		const final = finalPrimary || finalBin || finalIso || finalImg || finalEntry
		if (final) {
			final.title = title
			const serial = game.serial ? xmlValue(game.serial) : contentIdSerial(game.rom)
			if (serial) {
				final.serial = serial
			}
			if (final.crc) {
				// Games are keyed by CRC, so a later game with the same one
				// replaces the earlier. Discs that differ only in their audio
				// tracks share a data track, so this does happen.
				const previous = out[final.crc]
				if (previous && previous.title !== title) {
					console.log(`Dropped "${previous.title}", which shares CRC ${final.crc} with "${title}"`)
				}
				out[final.crc] = final
			}
			else if (final.status == 'nodump') {
				// Nothing.
				console.log('No dump for ' + final.title)
			}
			else {
				console.log("Couldn't find key for....")
				console.log(final)
			}
		}
	})
	return out
}

/**
 * The serial in a PlayStation content ID, the name a PSN package or license
 * goes by: "EP2696-PCSB00996_00-AIRRACESPEEDEURO.pkg" is "PCSB-00996". Such
 * a DAT has no serial of its own, and a database matched by serial drops a
 * game without one.
 */
function contentIdSerial(roms) {
	for (const entry of roms) {
		const match = /^[A-Z]{2}\d{4}-([A-Z]{4})(\d{5})_\d{2}-/.exec(path.basename(entry['$'].name))
		if (match) {
			return `${match[1]}-${match[2]}`
		}
	}
	return undefined
}

/**
 * Find the data tracks listed in a cue sheet.
 *
 * Returns the FILE of every track that is not AUDIO. Multi-session discs
 * whose tracks are all AUDIO (such as Atari Jaguar CD) keep their boot data
 * in the first track of session 2, so when no data track is found and the
 * sheet has a `REM SESSION 02` (or later), that track's FILE is returned.
 */
function cueDataTracks(filepath) {
	let data
	try {
		data = fs.readFileSync(filepath, {encoding: 'utf8'})
	} catch (err) {
		return []
	}

	const fileStmt = /^\s*FILE\s+"([^"]+)"\s+(.*)$/
	const trackStmt = /^\s*TRACK\s+(\d+)\s+(.*)$/
	const sessionStmt = /^\s*REM\s+SESSION\s+(\d+)/i

	const tracks = []
	let lastFile = null
	let session = 1
	let sessionTwoTrack = null

	for (const line of data.split(/\r?\n/)) {
		let match = line.match(sessionStmt)
		if (match) {
			session = Number(match[1])
			continue
		}
		match = line.match(fileStmt)
		if (match) {
			lastFile = match[1]
			continue
		}
		match = line.match(trackStmt)
		if (match && lastFile != null) {
			if (match[2] != 'AUDIO') {
				tracks.push(lastFile)
			}
			if (session >= 2 && sessionTwoTrack == null) {
				sessionTwoTrack = lastFile
			}
		}
	}

	if (tracks.length == 0 && sessionTwoTrack != null) {
		return [sessionTwoTrack]
	}

	return tracks
}

/**
 * Find the data tracks listed in a gdi file.
 */
function gdiDataTracks(filepath) {
	let data
	try {
		data = fs.readFileSync(filepath, {encoding: 'utf8'})
	} catch (err) {
		return []
	}

	const stmt = /^\s*\d+\s+\d+\s+(\d+)\s+(\d+)\s+"([^"]+)"\s+\d+$/

	const tracks = []

	// The first line only holds the track count.
	for (const line of data.split(/\r?\n/).slice(1)) {
		const match = line.match(stmt)
		if (match && !(match[1] == 0 && match[2] == 2352)) {
			tracks.push(match[3])
		}
	}

	return tracks
}

module.exports = {
	cleanGameName,
	cleanSerial,
	collectGames,
	cueDataTracks,
	datPublisher,
	gdiDataTracks,
	getEnhancementHw,
	getTags,
	getExtensions,
	getLanguages,
	getGameEntry,
	getGamesFromXml,
	getHeader,
	getOptions,
	grabDiscNumber,
	hasDiscIndex,
	isRedump,
	isTosec,
	keepDatFlag,
	normalizeCountries,
	normalizeLanguages,
	processDat,
	reportRun,
	romFilename,
	sameEntry,
	validEntry,
	validRom,
	withoutVersion
}
