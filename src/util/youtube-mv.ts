import {
	isVoiceList,
	withoutVoiceCredit,
	splitVoiceTitle,
} from './youtube-synth';

const japanese = /[ぁ-ヿ一-鿿]/;
const dash = /\s+[-–—－]\s+/;
const quotes =
	/^(?:「[^」]+」|『[^』]+』|｢[^｣]+｣|"[^"]+"|'[^']+'|“[^”]+”|‘[^’]+’)$/;
const videoLabel = /^(?:official\s+)?(?:music\s+video|mv|pv)\s*/i;
const videoEnd =
	/(?:\s*[(（【［[]\s*(?:official|full|(?:official\s+)?(?:music\s+video|mv|pv)|official\s+video|オリジナル(?:曲|MV)|フルMV|original)\s*[)）】］\]]|\s+-music video-|(?:\s+|\s*[:：]\s*)(?:official\s+)?(?:music\s+video|mv|pv|official\s+video))$/i;
const originalTag =
	/^(?:オリジナル(?:楽曲|曲|MV)?|original(?: anime)?(?: mv)?|animation mv|music video|mv|pv|公式|official)$/i;

function comparable(value: string) {
	return value
		.normalize('NFKC')
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/\.\s+(?=[A-Z]{2}$)/, '.')
		.toLowerCase();
}

function unquote(value: string) {
	return quotes.test(value) ? value.slice(1, -1).trim() : value;
}

// Only treat an English subtitle as a translation in a labelled MV or
// voice credit. Keep mix/version names and parenthesised Japanese lyrics.
function song(value: string, translated = false) {
	const name = unquote(value.trim().replace(videoEnd, '').trim());
	const base = unquote(withoutVoiceCredit(name).replace(videoEnd, '').trim())
		.replace(/\s*[(（]from\s+[^）)]+[）)]$/i, '')
		.replace(/･/g, '・');
	const translation = /^(.+?)\s+\/\s+[a-z][a-z '’!?,.-]*$/i.exec(base);
	if (
		translation &&
		japanese.test(translation[1]) &&
		!/\b(?:remix|version|edit|live|acoustic)\b/i.test(base)
	) {
		return translation[1];
	}
	if (
		(translated || base !== name) &&
		japanese.test(base) &&
		!/\b(?:mix|remix|version|ver|edit|live|acoustic|feat|remaster(?:ed)?)\b/i.test(
			base,
		)
	) {
		return unquote(
			base
				.replace(/\s*[(（][a-zA-Z][a-zA-Z0-9 '’.,!?&-]*[）)]$/, '')
				.trim(),
		);
	}
	return base;
}

function credited(artist: string, track: string) {
	return artist && track ? { artist, track, artistIsCredited: true } : null;
}

/** Parts of a bilingual byline can corroborate a title in either language. */
function channelNames(channel: string, cleaned: string) {
	const parts = channel
		.split(
			/\s+[/／]\s*|[/／]\s+|(?<=[ぁ-ヿ一-鿿])(?:[/／-]|,\s+)(?=[A-Za-z])/,
		)
		.map((part) =>
			part
				.replace(/\s+official(?:\s+(?:youtube\s+)?channel)?$/i, '')
				.trim(),
		);
	const primary = parts[0].replace(/^([ぁ-ヿ一-鿿]+P)\s+[a-z].*$/i, '$1');
	const artist =
		primary !== parts[0] ||
		(parts.length > 1 && /[/／,]/.test(cleaned)) ||
		(!japanese.test(channel) && primary !== channel)
			? primary
			: cleaned;
	const names = new Set([...parts, artist].map(comparable));
	const suffixless = channel.replace(/(?<=[ぁ-ヿ一-鿿])official$/i, '');
	names.add(comparable(suffixless));
	const reversed = /^([A-Za-z][a-zA-Z .'-]+)\s+([ぁ-ヿ一-鿿]+)$/.exec(
		channel,
	);
	if (reversed) {
		names.add(comparable(reversed[1]));
		names.add(comparable(reversed[2]));
	}
	if (/vevo$/i.test(channel)) {
		names.add(comparable(channel.slice(0, -4)));
	}
	return { artist, names };
}

// Bilingual uploads sometimes repeat the complete artist/song pair in
// reverse order. A second separator alone is insufficient evidence.
function firstLanguage(title: string, matches: (name: string) => boolean) {
	const mirrored = /^(.+?)\s+\/\s+(.+?)\s+[-–—]\s+.+?\s+\/\s+(.+)$/.exec(
		title,
	);
	if (
		mirrored &&
		matches(mirrored[2]) &&
		(matches(mirrored[3]) ||
			(japanese.test(mirrored[1]) && /^[a-zA-Z .'-]+$/.test(mirrored[3])))
	) {
		return credited(mirrored[2], mirrored[1]);
	}
	const bilingual =
		/^(.+?)\s+[-–—]\s+(.+?)(?:\s*[,，]\s+|\s+[/／]\s+|\u3000+)([a-zA-Z][^/／]*?)\s+[-–—]\s+(.+)$/i.exec(
			title,
		);
	if (!bilingual || !japanese.test(bilingual[1] + bilingual[2])) {
		return null;
	}
	const [, artist, track, english, other] = bilingual;
	if (
		!matches(artist) &&
		!matches(english) &&
		withoutVoiceCredit(track) === track &&
		withoutVoiceCredit(other) === other
	) {
		return null;
	}
	if (matches(withoutVoiceCredit(track))) {
		return null;
	}
	if (
		japanese.test(track) ||
		comparable(english) === comparable(track) ||
		comparable(other) === comparable(track)
	) {
		return credited(artist.trim(), song(track, true));
	}
	return null;
}

// A label immediately before or after a quoted title fixes the order.
// Request the full byline lazily only for a potential producer alias.
function markedSong(
	raw: string,
	cleaned: string | null,
	readChannel: () => string | null,
) {
	const body = raw.replace(videoLabel, '');
	const quoted = /^((?:「[^」]+」|『[^』]+』|｢[^｣]+｣|"[^"]+"))\s*(.*)$/.exec(
		body,
	);
	if (!quoted) {
		return null;
	}
	const tail = quoted[2].replace(videoLabel, '');
	if (body === raw && tail === quoted[2]) {
		return null;
	}
	const track = unquote(quoted[1]);
	if (!track) {
		return null;
	}
	if (!tail) {
		return { artist: null, track };
	}
	const credit = /^[-–—－/／]\s*(\S.*)$/.exec(tail)?.[1];
	if (!credit) {
		return null;
	}
	const producer = withoutVoiceCredit(credit);
	if (producer && producer !== credit) {
		const channel = readChannel();
		if (channel) {
			const local = channelNames(channel, cleaned ?? channel);
			if (local.names.has(comparable(producer))) {
				return credited(
					japanese.test(producer) ? producer : local.artist,
					track,
				);
			}
		}
	}
	return credited(credit, track);
}

// An unspaced slash is ambiguous. Require a recognised credit, a matching
// channel name or a corroborating release heading before overriding it.
function separatedSong(
	split: RegExpExecArray,
	text: string,
	context: {
		matches: (name: string) => boolean;
		raw: string;
		channel: string;
		owner: string;
		description: string | null;
		original: boolean;
		official: boolean;
	},
) {
	const [, left, right] = split;
	const { matches, raw, channel, owner, description, original, official } =
		context;
	const voiceSong = /^(.+?)[「『]([^」』]+)[」』]$/.exec(left);
	if (voiceSong && isVoiceList(voiceSong[1]) && matches(right)) {
		return credited(
			comparable(channel) === comparable(right) ? channel : right,
			voiceSong[2],
		);
	}
	// Some official voicebank channels publish songs from many producers.
	const project = /^(.+?)\s+project$/i.exec(channel);
	if (
		official &&
		project &&
		isVoiceList(project[1]) &&
		/\s+\/\s+/.test(text)
	) {
		const voice = /^(.*?)\s+\(([^)]+)\)$/.exec(right);
		return credited(
			left,
			voice && isVoiceList(voice[2]) ? voice[1] : right,
		);
	}
	if (/^[ぁ-ヿ一-鿿]+－[ぁ-ヿ一-鿿]+$/.test(text)) {
		return credited(left, right);
	}
	const localized = /^(.+?)\s+[(（]([ぁ-ヿ一-鿿]+)[)）]$/.exec(left);
	if (localized && matches(localized[1]) && /M\/V$/i.test(raw)) {
		return credited(localized[2], song(right, true));
	}
	// A release heading can confirm the order or restore word spacing,
	// but must not replace either side with a different advertised single.
	const single =
		/^(?:(?:new|\d+(?:st|nd|rd|th))\s*)?(?:digital\s+)?single\s*[「『]([^」』]+)[」』]/im
			.exec(description?.slice(0, 500) ?? '')?.[1]
			?.trim();
	if (
		single &&
		/[/／]/.test(text) &&
		!matches(right) &&
		comparable(right) === comparable(single)
	) {
		return credited(left, single);
	}
	const parsedTrack = song(right);
	const confirmed =
		single &&
		comparable(single).replace(/\s/g, '') ===
			comparable(parsedTrack).replace(/\s/g, '');
	if (matches(left)) {
		const alias = /^(.+?)\s+\/\s+(.+)$/.exec(right);
		if (
			alias &&
			matches(alias[2]) &&
			comparable(alias[2]) !== comparable(left)
		) {
			return credited(left, song(alias[1]));
		}
		return credited(left, confirmed ? single : parsedTrack);
	}
	if (
		matches(right) ||
		(original && matches(right.replace(/（\d+さい）$/, '')))
	) {
		return credited(
			matches(right) ? right : owner,
			song(left, /\s+(?:official\s+)?music video$/i.test(raw)),
		);
	}
	if (
		official &&
		/\(official\)$/i.test(raw) &&
		japanese.test(right) &&
		/\s[/／]\s/.test(text)
	) {
		return credited(right, song(left));
	}
	// The channel lists both forms of the author's name in reverse.
	const bilingual = /^([ぁ-ヿ一-鿿]+)\s+([a-z][a-z .'-]+)$/i.exec(left);
	if (
		bilingual &&
		comparable(channel) === comparable(`${bilingual[2]} ${bilingual[1]}`)
	) {
		return credited(bilingual[1], confirmed ? single : parsedTrack);
	}
	return null;
}

/** Resolve credit-bearing originals before the ambiguous generic slash rule. */
export function parseYouTubeMusicVideo(
	title: string,
	channelArtist: string | null,
	readChannel: () => string | null,
	description: string | null,
) {
	const raw = title
		.normalize()
		.replace(/[\u200b\u200c\ufeff]/g, '')
		.trim();
	const marked = markedSong(raw, channelArtist, readChannel);
	if (marked) {
		return marked;
	}
	const tag = /^(?:【([^】]+)】|\[(Music Video)\])\s*/i.exec(raw);
	const prefix = tag?.[1] ?? tag?.[2] ?? '';
	const original = prefix && originalTag.test(prefix);
	const voiceTag = prefix && isVoiceList(prefix);
	const official = videoEnd.test(raw);
	const hasVoices = /(?:feat(?:uring)?|ft)[.．\s]/i.test(raw);
	if (
		!tag &&
		!official &&
		!hasVoices &&
		!japanese.test(raw) &&
		!/[「『｢]/.test(raw)
	) {
		return null;
	}
	const channel = channelArtist ? (readChannel() ?? '') : '';
	const { artist: owner, names } = channelNames(channel, channelArtist ?? '');
	const matches = (credit: string) =>
		!!credit &&
		(names.has(comparable(credit)) ||
			(/vevo$/i.test(channel) &&
				names.has(comparable(credit).replace(/\s/g, ''))));
	let text =
		tag && (original || voiceTag || matches(prefix))
			? raw.slice(tag[0].length)
			: raw;

	// Theme tie-ins can themselves contain a quoted programme title.
	text = text
		.replace(/\s*[(（][^()（）]*(?:テーマソング|主題歌|テーマ曲)[)）]/g, '')
		.replace(/\s*[:：]\s*Music Video\s*\([^()]+ - [^()]+\)$/i, '')
		.replace(/\s+-\s+Music Video$/i, '')
		.replace(/\s+M\/V$/i, '')
		.trim();
	const pair = firstLanguage(text, matches);
	if (pair) {
		return pair;
	}

	const endTag = /\s*【([^】]+)】$/.exec(text);
	if (endTag && (original || voiceTag)) {
		const name = endTag[1].split(/[/／]/).at(-1)?.trim() ?? '';
		text = text.slice(0, endTag.index).trim();
		if (voiceTag) {
			text = text.replace(
				/【オリジナル(?:曲)?】\s*[/／]\s*【[^】]+】.+$/,
				'',
			);
		}
		if (matches(name) || (japanese.test(name) && channel.includes(name))) {
			return credited(name, song(text));
		}
	}
	text = text.replace(videoEnd, '').trim();
	// A voice inside the first field belongs to the song, not the uploader.
	const voiceFirst = /^(.+?)\s+[-–—]\s*(\S.*)$/.exec(text);
	if (
		hasVoices &&
		voiceFirst &&
		withoutVoiceCredit(voiceFirst[1]) !== voiceFirst[1] &&
		(matches(voiceFirst[2]) ||
			(voiceFirst[2].length >= 4 && channel.startsWith(voiceFirst[2])))
	) {
		return credited(
			voiceFirst[2],
			song(voiceFirst[1].replace(videoLabel, '')),
		);
	}

	// Numbered music video series: Artist #12 「Song」. Also handle
	// voice names both inside and outside the title quotes.
	const named =
		/^∴?([^「『｢"“]+?)\s*(?:#\s*\d+\s*)?(「[^」]+」|『[^』]+』|｢[^｣]+｣|"[^"]+"|'[^']+'|“[^”]+”)\s*(.*)$/.exec(
			text,
		);
	if (
		named &&
		!dash.test(named[1]) &&
		!/[–—-]$|[/／]/.test(named[1]) &&
		!videoLabel.test(named[1]) &&
		(matches(named[1]) ||
			hasVoices ||
			/#\s*\d+\s*[「『]/.test(text) ||
			(official && japanese.test(named[1])) ||
			/^(?:MV|Music Video)(?:\s*[/|]|$)/i.test(named[3]))
	) {
		const artist = withoutVoiceCredit(named[1].trim());
		return credited(artist, song(named[2], official));
	}

	const voice = splitVoiceTitle(text, matches);
	if (voice) {
		const track = song(voice.track, true);
		if (!voice.artist) {
			return { artist: owner || null, track };
		}
		// Prefer the publisher's spelling for full-width variants of a name.
		const artist =
			voice.artist.normalize('NFKC') === channel.normalize('NFKC')
				? channel
				: voice.artist;
		return credited(artist, track);
	}

	const split = /^(.+?)(?:\s*[/／－]\s*|\s+[-–—|｜]\s+)(.+)$/.exec(text);
	if (split) {
		return separatedSong(split, text, {
			matches,
			raw,
			channel,
			owner,
			description,
			original: !!original,
			official,
		});
	}
	if (voiceTag || ((original || (prefix && matches(prefix))) && !named)) {
		const track = song(text, Boolean(prefix && matches(prefix)));
		if (track) {
			return { artist: owner || null, track };
		}
	}
	const bare = text.replace(/\s*【[^】]+】$/, '');
	if (withoutVoiceCredit(bare) !== bare) {
		const track = song(bare);
		if (track) {
			return { artist: owner || null, track };
		}
	}
	return null;
}
