/**
 * The original artist, performer and uploader can all be different. Only
 * explicit credits should override the user's saved channel artist.
 */
type CoverInfo = {
	track: string;
	artist: string | null;
	artistIsCredited?: true;
};

const japaneseCover =
	/[歌唄]ってみた|うたってみた|歌いました|弾いてみた|カバー/;
const coverBy = /\bcover(?:ed)?(?:\s+|\.\s*)by\b|翻唱\s*[:：]/i;
const sungBy =
	/(?:[歌唄]ってみた|うたってみた)(?:のは|[。.]?\s*(?:by\b|ver\.?(?=\W))|\s+)(?=\s*[^【】\s(（])/i;
const afterCover = /[(（]\s*cover\s*[)）]\s*(?:[/／]|[-–—]\s*ver\.)\s*/i;
const coverTag =
	/[(（［【[]\s*(?:(?:[\w-]+\s+)?cover|翻唱|カバー)\s*[)）］】\]]$/i;
const coverPrefix = /^(?:【|\[)\s*(?:cover|翻唱)\s*[】\]]/i;
const trailingCover =
	/(?:\s\/|\/(?=[぀-ヿ一-鿿])|[／|｜】》"])[^|｜]*\s+(?:cover-?|翻唱)(?:\s*【[^】]*】)*$/i;
const bracketTags = /【[^】]*】|［[^］]*］|\[[^\]]*\]/g;
// Unspaced slashes occur in both 曲名/歌手 and AC/DC. Require a CJK neighbour.
const slash = /／|\s+\/\/?\s*|\/\/?\s+|(?<=[぀-ヿ一-鿿])\/|\/(?=[぀-ヿ一-鿿])/;
const dash = /\s+[-–—]+\s+|－|(?<=[一-鿿])\s*-\s*(?=[一-鿿])/;

function comparable(value: string): string {
	// YouTube wraps linked handles with invisible direction controls.
	return value
		.normalize('NFKC')
		.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
		.replace(/[‘’]/g, "'")
		.toLowerCase()
		.trim();
}

/**
 * Confirm a candidate from the title. A slash alone can just as easily
 * introduce the original artist. Keep the whole credit for collaborations.
 */
function isPerformer(name: string, channel: string, description: string) {
	const credit = comparable(name);
	const publisher = comparable(channel).replace(/\s/g, '');
	const artists = credit.split(
		/\s*(?:×|&| x | with |、)\s*|(?<=[぀-ヿ一-鿿])\s+(?=[぀-ヿ一-鿿])/,
	);
	if (
		publisher &&
		[credit, ...artists].some(
			(part) => part.replace(/\s/g, '') === publisher,
		)
	) {
		return true;
	}

	// The channel may only have a romanized name. Use an explicit vocal
	// credit to corroborate the title, never take arbitrary description text.
	return description.split(/\r?\n\s*/).some((line, i, lines) => {
		const vocal =
			/^[\s\p{S}]*(?:vocals?|歌唱?|唄|翻唱)(?:、mix)?(?:[\s:：/｜|\p{So}]+(.*))?$/iu.exec(
				line,
			);
		if (!vocal) {
			return false;
		}
		const value = vocal[1] || lines[i + 1] || '';
		return comparable(value.split(/[（(@＠]|\s+\//, 1)[0]) === credit;
	});
}

/** Strip the credit wrapper, extra roles and trailing tags, retaining duets. */
function performer(value: string): string {
	return value
		.replace(/^\s*[:：/／]?\s*/, '')
		.split(
			/\)(?![\p{L}\p{N}])|[）】］\]|｜┃【［[]|\s+#|\s+\/\s+.+\s+(?:choreography|arrangement|mix)\b/iu,
			1,
		)[0]
		.replace(/(?:（|\s+\().*$/, '')
		.trim();
}

/** Look for confirmation when a dash could be either "Artist - Song" or "Song - Artist". */
function isTrackFirst(
	left: string,
	right: string,
	description: string,
	fallback: boolean,
) {
	if (!description) {
		return fallback;
	}
	const text = comparable(description)
		.replace(/["“”,]/g, '')
		.replace(/\boriginally\s+by\b/g, 'by');
	const first = comparable(left);
	const second = comparable(right);
	const original = /(?:^|\n)\s*原唱\s*[:：]\s*([^\n]+)/
		.exec(text)?.[1]
		.trim();
	if (
		original &&
		first.startsWith(original) !== second.startsWith(original)
	) {
		return second.startsWith(original);
	}
	const namedSong = /(?:歌名|曲名|\btitled\b|\bberjudul\b)\s*:?\s*(.+)/.exec(
		text,
	)?.[1];
	if (
		namedSong &&
		namedSong.startsWith(first) !== namedSong.startsWith(second)
	) {
		return namedSong.startsWith(first);
	}
	if (
		text.includes(`${first} by ${second}`) ||
		text.includes(`${first} is from ${second}'s`) ||
		text.includes(`${second} - ${first} (official`)
	) {
		return true;
	}
	if (text.includes(`${second} by ${first}`)) {
		return false;
	}
	return fallback;
}

function extractTrack(
	song: string,
	channel: string,
	description: string,
	trackFirst: boolean,
): string {
	const quoted =
		/[「『｢《“"]([^」』｣》”"]+)[」』｣》”"]|(?:^|\s)'(.+?)'(?=\s|$)/.exec(
			song,
		);
	if (quoted) {
		// A pair of quotes may enclose "Artist (romanization)- Song".
		const inside = quoted[1] ?? quoted[2];
		return inside
			.replace(/^.+\)\s*-\s+/, '')
			.split(slash, 1)[0]
			.trim();
	}

	// When the performer leads, even an unspaced dash can be a separator.
	const leading = channel && song.slice(0, channel.length);
	if (leading && comparable(leading) === comparable(channel)) {
		const remainder = song.slice(leading.length);
		if (/^\s*[-–—/／]/.test(remainder)) {
			return remainder.replace(/^\s*[-–—/／]\s*/, '').trim();
		}
	}

	const [head, tail] = song.split(slash, 2);
	// A songwriter line can disambiguate the less common "Writer / Song".
	const writer =
		/^(?:music\s*&\s*words|作詞・作曲|作词作曲)\s*[-:：]\s*(.+)$/im.exec(
			description,
		)?.[1];
	if (tail && writer && comparable(writer) === comparable(head)) {
		return tail.trim();
	}
	// Bilingual Chinese credits sometimes romanize the given name with a
	// hyphen, e.g. "曲名 English Title - 姓名 Family Given-Name".
	const bilingual =
		/^(\p{Script=Han}+)\s+[A-Za-z ']+\s*[-–—]\s*\p{Script=Han}{2,4}\s+[A-Z][a-z]+ [A-Z][a-z]+-[A-Z][a-z]+$/u.exec(
			head,
		);
	if (bilingual) {
		return bilingual[1];
	}
	const split = dash.exec(head);
	if (!split) {
		return head.split(/\s+[|｜]\s+/, 1)[0].trim();
	}
	const left = head.slice(0, split.index).trim();
	const right = head.slice(split.index + split[0].length).trim();
	const track = isTrackFirst(left, right, description, trackFirst)
		? left
		: right;
	// When both halves include a Latin transcription followed by Han text,
	// keep the native spelling, just as for parenthesized transcriptions.
	const transcribed = /^[A-Za-z '-]+\s+(\p{Script=Han}+)$/u;
	return transcribed.test(left) && transcribed.test(right)
		? track.replace(transcribed, '$1')
		: track;
}

/** Isolate the song before "cover by" and any arrangement notes. */
function beforeCoverBy(prefix: string, japaneseTitleOrder: boolean) {
	const parenthesis = /[(（][^()（）]*$/.exec(prefix);
	let song = parenthesis
		? prefix.slice(0, parenthesis.index)
		: prefix
				.trim()
				.replace(
					/(?:\b(?:one take\s+)?(?:acoustic|rock|piano|drum|guitar|saxophone|vocal)|(?:木箱鼓\s*)?cajon)$/i,
					'',
				);
	song = song.trim();
	const trackFirst =
		song.endsWith('//') ||
		(japaneseTitleOrder && !parenthesis && /[ぁ-ヿ]/.test(song));
	if (/[|｜]$/.test(song)) {
		// Song by Original Artist | Acoustic Cover by Performer
		song = song.split(/\s+by\s+/, 1)[0];
	}
	return { song: song.replace(/[\s[【|｜┃/／–—-]+$/, ''), trackFirst };
}

/** Split explicit performance credits before removing bracketed tags. */
function splitCoverCredit(
	raw: string,
	channel: string,
	japaneseTitleOrder: boolean,
) {
	const by = coverBy.exec(raw);
	if (by) {
		const before = beforeCoverBy(
			raw.slice(0, by.index),
			japaneseTitleOrder,
		);
		let artist = performer(raw.slice(by.index + by[0].length));
		if (
			artist.startsWith('@') &&
			comparable(artist.slice(1)) === comparable(channel)
		) {
			artist = artist.slice(1);
		}
		// Some descriptions of the arrangement follow the channel credit.
		if (
			channel &&
			artist.startsWith(channel) &&
			/^\s+(?:鋼琴|钢琴|吉他|爵士鼓|ピアノ|piano|guitar).*cover$/i.test(
				artist.slice(channel.length),
			)
		) {
			artist = channel;
		}
		return artist && before.song ? { ...before, artist } : null;
	}

	// Song - Original (Cover) / Performer, or Song 歌ってみた ver. Performer.
	const after = afterCover.exec(raw);
	const marker =
		after ?? sungBy.exec(raw) ?? /【歌ってみた】(?=[^【\s])/.exec(raw);
	if (marker && marker.index > 0) {
		const artist = performer(raw.slice(marker.index + marker[0].length));
		if (artist) {
			return {
				song: raw.slice(0, marker.index),
				artist,
				trackFirst: true,
			};
		}
	}
	return null;
}

function cleanCoverSong(song: string, hasCredit: boolean): string {
	// Brackets can enclose the song itself, e.g. tuki.【晩餐歌】を歌ってみた.
	const bracketed = /【([^】]+)】\s*(?:を歌ってみた|$)/.exec(song);
	if (
		bracketed &&
		(hasCredit || song.includes('を歌ってみた')) &&
		!japaneseCover.test(bracketed[1])
	) {
		// Some bilingual uploads append a translation in the same brackets.
		return bracketed[1]
			.replace(
				/^(\p{Script=Han}+)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+$/u,
				'$1',
			)
			.trim();
	}
	let cleaned = song.replace(bracketTags, '').trim();
	if (!hasCredit) {
		cleaned = cleaned
			.replace(coverTag, '')
			.replace(/(?:\s+|[-|｜])(?:cover-?|翻唱)$/i, '');
	}
	return cleaned
		.replace(
			/[＠@]?\s*を?(?:[歌唄]ってみた|うたってみた|歌いました|弾いてみた|カバー)$/,
			'',
		)
		.replace(/\s*[/／]?\s*$/, '')
		.replace(/^☪\s*/, '')
		.trim();
}

/**
 * Parse marked covers only. Leave unmarked titles to the existing parser.
 */
export function parseYouTubeCover(
	title: string,
	channelArtist: string,
	description: string,
	japaneseTitleOrder: boolean,
): CoverInfo | null {
	const raw = title
		.normalize()
		.trim()
		.replace(/(?:\s+#[\p{L}\p{N}_-]+)+$/u, '');
	const japanese = japaneseCover.test(raw);
	// "Cover by Performer《Song-Original》" and "Cover | Performer - Song (Original)".
	const leadingCredit = /^cover(?:ed)?\s+by\s+([^《]+)《([^》]+)》/i.exec(
		raw,
	);
	if (leadingCredit) {
		return {
			track: leadingCredit[2].split(dash, 1)[0].trim(),
			artist: leadingCredit[1].trim(),
			artistIsCredited: true,
		};
	}
	const prefix =
		/^(?:cover\s*[|｜]|\[cover\])\s*(.+?)\s+[-–—]\s+(.+?)\s+\([^)]+\)$/i.exec(
			raw,
		);
	if (prefix) {
		return { track: prefix[2], artist: prefix[1], artistIsCredited: true };
	}
	const channel =
		channelArtist
			.replace(
				/(?:公式)?(?:ちゃんねる|チャンネル)$|(?:YouTube |[-\s])?(?:Official )?Channel$/i,
				'',
			)
			.trim() || channelArtist;
	const credit = splitCoverCredit(raw, channel, japaneseTitleOrder);
	const following = /^(.+?)\s+cover\s*[|｜]\s*(.+)$/i.exec(raw);
	if (following && isPerformer(following[2], channel, description)) {
		return {
			track: following[1].trim(),
			artist: following[2].trim(),
			artistIsCredited: true,
		};
	}
	// A bare final word in titles like "Artist - Take Cover" is not a tag.
	if (
		!credit &&
		!japanese &&
		!coverPrefix.test(raw) &&
		!coverTag.test(raw) &&
		!trailingCover.test(raw)
	) {
		return null;
	}

	// Artist【Song】Singer Cover or Artist "Song" - Singer Cover.
	const quoted =
		/[【《“"]([^】》”"]+)[】》”"]\s*[-–—]?\s*([^【(（]+?)\s+(?:cover|翻唱)$/i.exec(
			raw,
		);
	if (
		!credit &&
		quoted &&
		!japaneseCover.test(quoted[1]) &&
		(quoted.index > 0 || isPerformer(quoted[2], channel, description))
	) {
		return {
			track: quoted[1],
			artist: quoted[2].trim(),
			artistIsCredited: true,
		};
	}

	let song = cleanCoverSong(credit?.song ?? raw, Boolean(credit));
	let artist = credit?.artist;
	if (!artist && japanese) {
		const at = /\s+[@＠]\s*(.+)$/.exec(song);
		if (at) {
			artist = at[1];
			song = song.slice(0, at.index);
		}
	}

	const parts = song.split(slash);
	const tail = parts.length > 1 ? parts.at(-1)?.trim() : null;
	const tag = /^【([^】]+)】/.exec(raw)?.[1];
	// A confirmed collaboration in the title is more specific than a channel tag.
	if (!artist && japanese) {
		const names = /【([^【】]*[×＆&、][^【】]*)】/.exec(raw)?.[1];
		const group = names
			?.split(/[/／]/)
			.find((part) => /[×＆&、]/.test(part));
		if (group && isPerformer(group, channel, description)) {
			// 曲名 / ユニット名cover【所属 / メンバー一覧】
			const unit = /^(.+(?:組|隊|団|ユニット))cover$/i.exec(tail ?? '');
			artist = unit?.[1] ?? group.trim();
		}
	}
	if (!artist && tail && isPerformer(tail, channel, description)) {
		artist = tail;
	}
	if (
		!artist &&
		tag &&
		!japaneseCover.test(tag) &&
		isPerformer(tag, channel, description)
	) {
		artist = tag;
	}

	// Some utaite omit spaces on both sides of a Latin title/artist slash.
	if (
		japanese &&
		parts.length === 1 &&
		/^[^/\s]+\/[^/\s]*[a-z][^/\s]*$/.test(song)
	) {
		song = song.split('/', 1)[0];
	}
	const trackFirst =
		japanese ||
		(credit?.trackFirst ??
			((japaneseTitleOrder || parts.length > 1) && /[ぁ-ヿ]/.test(song)));
	const track = extractTrack(song, channel, description, trackFirst);
	if (!track) {
		return null;
	}
	return artist
		? { track, artist, artistIsCredited: true }
		: { track, artist: channel || null };
}
