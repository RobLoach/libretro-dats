const test = require('node:test')
const assert = require('node:assert')
const {cleanGameName, cleanSerial, collectGames, getGameEntry, grabDiscNumber, hasDiscIndex, romFilename, sameEntry, validRom} = require('..')

// A DAT name that marks the source as TOSEC, which is the only one whose
// titles carry two-letter country codes.
const TOSEC = 'database/metadat/tosec/Test'

/**
 * Build the entry a single ROM produces, the way processDat() does.
 */
function entryFor(rom, name = 'Test') {
	const games = collectGames([{[rom.crc]: rom}], name)
	const gameName = Object.keys(games)[0]
	const [{clean, rom: entry}] = games[gameName]
	return getGameEntry(gameName, clean, entry)
}

/**
 * Pull every game name out of a stretch of DAT output.
 */
function namesIn(output) {
	return [...output.matchAll(/^\tname "([^"]*)"$/gm)].map((match) => match[1])
}

test('writes out a game entry', function () {
	const output = entryFor({
		title: 'Some Game (USA)',
		name: 'Some Game (USA).iso',
		size: '100',
		crc: 'abcd1234',
		md5: 'deadbeef',
		sha1: 'c0ffee'
	})
	assert.strictEqual(output, `
game (
	name "Some Game (USA)"
	region "USA"
	rom ( name "Some Game (USA).iso" size 100 crc ABCD1234 md5 DEADBEEF sha1 C0FFEE )
)`)
})

test('leaves out hashes the source did not provide', function () {
	const output = entryFor({title: 'Some Game', name: 'Some Game.iso', crc: 'abcd1234'})
	assert.match(output, /rom \( name "Some Game\.iso" crc ABCD1234 \)/)
})

test('detects the region from a multi-region title', function () {
	assert.match(entryFor({title: 'Some Game (Japan, USA)', name: 'a.iso', crc: '1'}), /region "Japan \/ USA"/)
	assert.match(entryFor({title: 'Some Game (USA, Europe) (En,Fr)', name: 'd.iso', crc: '4'}), /region "USA \/ Europe"\n/)
	assert.match(entryFor({title: 'Some Game (Europe)', name: 'b.iso', crc: '2'}), /region "Europe"/)
})

test('detects the region from a TOSEC country code', function () {
	assert.match(entryFor({title: 'Some Game (1990)(Ocean)(DE)', name: 'c.iso', crc: '3'}, TOSEC), /region "Germany"/)
})

test('detects the languages from a title', function () {
	assert.match(entryFor({title: 'Some Game (Europe) (En,Fr,De,Es,It)', name: 'a.iso', crc: '1'}), /\tregion "Europe"\n\tlanguage "English \/ French \/ German \/ Spanish \/ Italian"\n/)
	assert.match(entryFor({title: 'Some Game (Japan) (En)', name: 'b.iso', crc: '2'}), /language "English"\n/)
	assert.doesNotMatch(entryFor({title: 'Some Game (USA, Europe) (Rev 1)', name: 'c.iso', crc: '3'}), /language/)
})

test('detects the languages from TOSEC language codes and translations', function () {
	assert.match(entryFor({title: 'Some Game (1990)(Ocean)(en)', name: 'a.tzx', crc: '1'}, TOSEC), /language "English"\n/)
	assert.match(entryFor({title: 'Some Game (1990)(Ocean)(de-fr)', name: 'b.tzx', crc: '2'}, TOSEC), /language "German \/ French"\n/)
	assert.match(entryFor({title: 'Some Game (1990)(Ocean)(DE)', name: 'c.tzx', crc: '3'}, TOSEC), /region "Germany"\n\trom/)
	assert.match(entryFor({title: 'Some Game (1990)(Ocean)[tr ru]', name: 'd.tzx', crc: '4'}, TOSEC), /language "Russian"\n/)
})

test('writes the release date alongside the region', function () {
	const output = entryFor({title: 'Some Game (1990)(Ocean)(DE)', name: 'd.iso', crc: '4'}, TOSEC)
	assert.match(output, /\treleaseyear "1990"\n\tpublisher "Ocean"\n\tregion "Germany"\n/)
})

test('separates TOSEC co-publishers with a slash', function () {
	const output = entryFor({title: 'Some Game (1990)(Tengen - Domark)(EU-US)', name: 'f.iso', crc: '6'}, TOSEC)
	assert.match(output, /\tpublisher "Tengen \/ Domark"\n\tregion "USA \/ Europe"\n/)
})

test('splits a multi-serial entry into one game per serial', function () {
	const output = entryFor({title: 'Some Game (Europe)', name: 'e.iso', crc: '5', serial: 'SLES-01234 / SLES-05678'})
	assert.deepStrictEqual(namesIn(output), ['Some Game (Europe)', 'Some Game (Europe)'])
	assert.match(output, /serial "SLES-01234"/)
	assert.match(output, /serial "SLES-05678"/)
})

test('splits serials on commas and spaced slashes, but not on bare slashes', function () {
	const serialsOf = (serial) => [...entryFor({title: 'Some Game (Europe)', name: 'e.iso', crc: '5', serial})
		.matchAll(/^\tserial "([^"]*)"$/gm)].map((match) => match[1])
	assert.deepStrictEqual(serialsOf('SLES-1, SLES-2 / SLES-3'), ['SLES-1', 'SLES-2', 'SLES-3'])
	assert.deepStrictEqual(serialsOf('SLES-1,SLES-2'), ['SLES-1', 'SLES-2'])
	assert.deepStrictEqual(serialsOf('SLES-52046/P/GER'), ['SLES-52046/P/GER'])
})

test('writes a disc-suffixed serial alongside the plain one', function () {
	const output = entryFor({title: 'Some Game (USA) (Disc 2)', name: 'f.iso', crc: '6', serial: 'SLUS-00001'})
	assert.match(output, /serial "SLUS-00001"/)
	assert.match(output, /serial "SLUS-00001-1"/)
})

// https://github.com/RobLoach/libretro-dats/issues/38
test('does not suffix a serial that already carries the disc index', function () {
	const output = entryFor({title: 'Resident Evil 4 (USA) (Disc 2)', name: 'h.iso', crc: '8', serial: 'DL-DOL-G4BE-1-USA'})
	assert.deepStrictEqual([...output.matchAll(/^\tserial "([^"]*)"$/gm)].map((match) => match[1]), ['DL-DOL-G4BE-1-USA'])
})

test('tells a disc-indexed serial apart from one that is not', function () {
	assert.strictEqual(hasDiscIndex('DL-DOL-G4BE-0-USA', 1), true)
	assert.strictEqual(hasDiscIndex('DL-DOL-GU3X-1-FAH', 2), true)
	assert.strictEqual(hasDiscIndex('RVL-S6TJ-0-JPN-B0', 1), true)
	// The index has to be the disc's own, or the serial is suffixed as usual.
	assert.strictEqual(hasDiscIndex('DL-DOL-G4BE-0-USA', 2), false)
	// Wii discs that each have their own serial carry no index.
	assert.strictEqual(hasDiscIndex('RVL-RB5E-USA', 2), false)
	assert.strictEqual(hasDiscIndex('SLPS-01528', 2), false)
})

test('ignores placeholder serials', function () {
	const output = entryFor({title: 'Some Game', name: 'g.iso', crc: '7', serial: 'N/A'})
	assert.doesNotMatch(output, /serial/)
})

// https://github.com/RobLoach/libretro-dats/issues/3
test('keeps colliding titles under the one name', function () {
	// Both titles clean up to "Cool Game", as the date and publisher are
	// stripped. They are different dumps, so both belong in the DAT, under
	// the name of the game rather than a numbered alt.
	const games = collectGames([{
		AAAAAAAA: {title: 'Cool Game (1991)(Ocean)', name: 'a.iso', crc: 'AAAAAAAA'},
		BBBBBBBB: {title: 'Cool Game (1993)(Ocean)', name: 'b.iso', crc: 'BBBBBBBB'}
	}], 'Test')

	assert.deepStrictEqual(Object.keys(games), ['Cool Game'])
	assert.deepStrictEqual(games['Cool Game'].map((game) => game.rom.crc), ['AAAAAAAA', 'BBBBBBBB'])

	const output = games['Cool Game'].map((game) => getGameEntry('Cool Game', game.clean, game.rom)).join('')
	assert.deepStrictEqual(namesIn(output), ['Cool Game', 'Cool Game'])
	// The dates still tell the two apart.
	assert.match(output, /releaseyear "1991"/)
	assert.match(output, /releaseyear "1993"/)
})

test('keeps every title that collides, in the order found', function () {
	const games = collectGames([{
		A: {title: 'Cool Game (1991)', name: 'a.iso', crc: 'A'},
		B: {title: 'Cool Game (1992)', name: 'b.iso', crc: 'B'},
		C: {title: 'Cool Game (1993)', name: 'c.iso', crc: 'C'}
	}], 'Test')
	assert.deepStrictEqual(games['Cool Game'].map((game) => game.rom.crc), ['A', 'B', 'C'])
})

test('adds the same dump only once', function () {
	// The same game turning up in two of the DAT's source files.
	const rom = {title: 'Cool Game (1991)', name: 'a.iso', crc: 'AAAAAAAA'}
	const games = collectGames([{AAAAAAAA: rom}, {AAAAAAAA: {...rom}}], 'Test')
	assert.deepStrictEqual(Object.keys(games), ['Cool Game'])
	assert.strictEqual(games['Cool Game'].length, 1)
})

test('keeps an alternate dump that shares a serial with the game', function () {
	const games = collectGames([{
		A: {title: 'Cool Game (USA)', name: 'a.bin', crc: 'A', serial: 'SLUS-1'},
		B: {title: 'Cool Game (USA) (Alt)', name: 'b.bin', crc: 'B', serial: 'SLUS-1'}
	}], 'Test')
	assert.deepStrictEqual(games['Cool Game (USA)'].map((game) => game.rom.crc), ['A', 'B'])
})

test('overrides the serial the source has wrong', function () {
	const games = collectGames([{
		A: {title: 'Cool Game (USA)', name: 'a.iso', crc: 'A', serial: 'SLUS12345'},
		B: {title: 'Other Game (USA)', name: 'b.iso', crc: 'B', serial: 'SLUS12346'}
	}], 'Test', {'Cool Game (USA)': 'SLUS-12345'})
	assert.strictEqual(games['Cool Game (USA)'][0].rom.serial, 'SLUS-12345')
	assert.strictEqual(games['Other Game (USA)'][0].rom.serial, 'SLUS12346')
})

test('fixes the PlayStation 2 serials Redump has wrong', function () {
	const games = collectGames([{
		A: {title: 'Arena Football - Road to Glory (USA)', name: 'a.iso', crc: 'A', serial: 'SLUS21568'},
		B: {title: 'TOCA Race Driver 2 (USA)', name: 'b.iso', crc: 'B', serial: 'SLUS21039'},
		C: {title: 'Need for Speed - Most Wanted (Europe) (En,Fr,De,Nl,Sv,Da,Fi,Pl)', name: 'c.iso', crc: 'C', serial: 'SLES-53558, SLES-53558/P, SLES53558/P'}
	}], 'database/metadat/redump/Sony - PlayStation 2')
	const serials = Object.values(games).flat().map(({rom, clean}) => getGameEntry(clean.title, clean, rom))
		.join('').match(/^\tserial "[^"]*"$/gm)
	assert.deepStrictEqual(serials, [
		'\tserial "SLUS-21568"',
		'\tserial "SLUS-21039"',
		'\tserial "SLES-53558"',
		'\tserial "SLES-53558/P"'
	])
})

test('leaves out invalid entries and .sav files', function () {
	const games = collectGames([{
		A: {title: 'Cool Game [BIOS]', name: 'a.iso', crc: 'A'},
		B: {title: 'Cool Game', name: 'b.sav', crc: 'B'},
		C: {title: 'Cool Game', name: 'c.iso', crc: 'C'}
	}], 'Test')
	assert.deepStrictEqual(Object.keys(games), ['Cool Game'])
})

test('recognizes the same entry by crc or serial', function () {
	assert.strictEqual(sameEntry({crc: 'A'}, {crc: 'A'}), true)
	assert.strictEqual(sameEntry({crc: 'A'}, {crc: 'B'}), false)
	assert.strictEqual(sameEntry({serial: 'SLUS-1'}, {serial: 'SLUS-1'}), true)
	assert.strictEqual(sameEntry({crc: 'A', serial: 'SLUS-1'}, {serial: 'SLUS-1'}), true)
	// An alternate dump of a disc shares its serial, but is its own entry.
	assert.strictEqual(sameEntry({crc: 'A', serial: 'SLUS-1'}, {crc: 'B', serial: 'SLUS-1'}), false)
	assert.strictEqual(sameEntry({}, {}), false)
})

test('only uses the serial of a later print when no other disc has it', function () {
	const games = collectGames([{
		A: {title: 'Some Game (Europe)', name: 'a.iso', crc: 'A', serial: 'SLES-00001'},
		B: {title: 'Some Game (Europe) (Rev 1)', name: 'b.iso', crc: 'B', serial: 'SLES-00001#2'},
		C: {title: 'Other Game (Europe)', name: 'c.iso', crc: 'C', serial: 'SLES-00002, SLES-00002#2'},
		D: {title: 'Third Game (Europe)', name: 'd.iso', crc: 'D', serial: 'SLES-00003#2'}
	}], 'Test')
	const serials = Object.fromEntries(Object.values(games).flat().map(({rom, clean}) => [
		clean.title,
		[...getGameEntry(clean.title, clean, rom).matchAll(/^\tserial "([^"]*)"$/gm)].map((match) => match[1])
	]))
	assert.deepStrictEqual(serials, {
		'Some Game (Europe)': ['SLES-00001'],
		'Some Game (Europe) (Rev 1)': [],
		'Other Game (Europe)': ['SLES-00002'],
		'Third Game (Europe)': ['SLES-00003']
	})
})

test('cleans up serials', function () {
	assert.strictEqual(cleanSerial(' SLUS 00001 '), 'SLUS-00001')
	assert.strictEqual(cleanSerial('#SLUS-00001'), 'SLUS-00001')
	assert.strictEqual(cleanSerial('SLES-52956#2'), 'SLES-52956')
	assert.strictEqual(cleanSerial('SCES-51159/ENG#2'), 'SCES-51159/ENG')
	assert.strictEqual(cleanSerial('SLES-00119 #2'), 'SLES-00119')
	assert.strictEqual(cleanSerial('Part #903075'), 'Part-903075')
	assert.strictEqual(cleanSerial('-SLUS-00001'), 'SLUS-00001')
	assert.strictEqual(cleanSerial('SLUS-"00001"'), 'SLUS-00001')
	assert.strictEqual(cleanSerial(''), '')
})

test('grabs the disc number', function () {
	assert.strictEqual(grabDiscNumber('Some Game (Disc 2)'), 2)
	assert.strictEqual(grabDiscNumber('Some Game (Disk 3)'), 3)
	assert.strictEqual(grabDiscNumber('Some Game'), false)
})

test('grabs the tape and side number', function () {
	assert.strictEqual(grabDiscNumber('Some Game (Tape 2)'), 2)
	assert.strictEqual(grabDiscNumber('Some Game (Tape 1 of 2 Side B)'), 1)
	assert.strictEqual(grabDiscNumber('Some Game (Disk 1 Side B)'), 1)
	assert.strictEqual(grabDiscNumber('Some Game (Side A)'), 1)
	assert.strictEqual(grabDiscNumber('Some Game (Side B)'), 2)
	assert.strictEqual(grabDiscNumber('Some Game (Side C)'), 3)
	assert.strictEqual(grabDiscNumber('Some Game (Side 2)'), 2)
	assert.strictEqual(grabDiscNumber('Some Game (Side #2)'), 2)
	assert.strictEqual(grabDiscNumber('Some Game (Side A - Program)'), 1)
	assert.strictEqual(grabDiscNumber('Some Game (Tape Version)'), false)
	assert.strictEqual(grabDiscNumber('Some Game (Siders, Ken)'), false)
})

test('sanitizes the rom filename', function () {
	assert.strictEqual(romFilename({name: 'sub/dir/Pokémon.iso'}), 'Pokemon.iso')
})

test('rejects .sav roms', function () {
	assert.strictEqual(validRom({name: 'Some Game.sav'}), false)
	assert.strictEqual(validRom({name: 'Some Game.iso'}), true)
	assert.strictEqual(validRom({name: 'Some Game.save.bin'}), true)
})

test('cleanGameName is what collectGames keys on', function () {
	const games = collectGames([{A: {title: 'Some Game (1990)(Ocean)', name: 'a.iso', crc: 'A'}}], 'Test')
	assert.deepStrictEqual(Object.keys(games), [cleanGameName('Some Game (1990)(Ocean)', 'Test').title])
})
