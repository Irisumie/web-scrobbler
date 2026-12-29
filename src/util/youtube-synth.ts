// Only remove a featured credit if the entire list names singing voices.
// A mixed lineup (e.g. a human guest and 初音ミク) must survive intact.
const voices = new Set([
	'初音ミク',
	'hatsunemiku',
	'mikuhatsune',
	'miku',
	'鏡音リン',
	'鏡音レン',
	'kagaminerin',
	'kagaminelen',
	'巡音ルカ',
	'megurineluka',
	'kaito',
	'meiko',
	'gumi',
	'megpoid',
	'ia',
	'vflower',
	'flower',
	'音街ウナ',
	'結月ゆかり',
	'重音テト',
	'kasaneteto',
	'tet0',
	'可不',
	'kafu',
	'星界',
	'狐子',
	'裏命',
	'羽累',
	'音楽的同位体可不',
	'足立レイ',
	'洛天依',
	'歌愛ユキ',
	'ナースロボ_タイプt',
	'心華',
	'雨衣',
	'ずんだもん',
	'東北きりたん',
	'神威がくぽ',
	'鏡音リンレン',
	'花隈千冬',
	'小春六花',
	'星尘',
	'可不kafu',
	'結月ゆかりμμ',
]);

export function isVoiceList(value: string): boolean {
	const credit = value.normalize('NFKC').toLowerCase().trim();
	const names = credit
		.split(/[、,・&×+／/]/)
		.map((s) =>
			s.replace(/\s/g, '').replace(/(?:sv2?|v[2-6]|append)$/, ''),
		);
	function known(list: string[]) {
		return list.every(
			(name) =>
				voices.has(name) ||
				(list.length > 1 &&
					/^(?:rin|len|ミク|リン|レン|ルカ|luka)$/.test(name)),
		);
	}
	return known(names) || known(credit.split(/\s+/));
}

/** Return the part before a confirmed voice credit, possibly empty. */
export function withoutVoiceCredit(value: string) {
	const credit =
		/(?:^|\s+|[（(]|(?<=[ぁ-ヿ一-鿿]))(?:feat(?:uring)?|ft)(?:\.|．|\s)\s*(.+?)\s*[)）]?$/i.exec(
			value
				.replace(
					/\s*[(（](?:Hatsune Miku|Kagamine Rin|Kagamine Len)[)）]$/i,
					'',
				)
				.replace(/\s*(?:【[^】]+】|\[V\d+(?:,V\d+)*\])$/i, ''),
		);
	if (!credit || !isVoiceList(credit[1])) {
		return value;
	}
	return value.slice(0, credit.index).trim();
}

// Credits may be followed by a second song/artist pair in translation.
// Only split the translation off when we actually found a voice credit.
export function splitVoiceTitle(
	title: string,
	matches: (name: string) => boolean,
) {
	const clean = title
		.replace(/\s*[[（(](?:オリジナル(?:曲)?|animation mv)[\]）)]$/i, '')
		.replace(
			/\s*[（(]\s*[a-z][^()（）]*?\s+[/–—-]\s+[^()（）]*[）)]$/i,
			'',
		);
	const parts = clean.split(
		/\s+[-–—:]\s+|\s*[／：]\s*|\s+\/\s*|\/\s+|(?<=[ぁ-ヿ一-鿿])\/|\/(?=[ぁ-ヿ一-鿿])/,
	);
	if (parts.length < 2 || parts.some((p) => !p)) {
		return null;
	}
	const [first, second, third] = parts;
	const songFirst = withoutVoiceCredit(first);
	if (songFirst && songFirst !== first && matches(second)) {
		return { artist: second, track: songFirst };
	}
	const hasTranslation =
		/[ぁ-ヿ一-鿿]/.test(first) && /^[a-z][a-z \d'.,!?-]*$/i.test(second);
	const singleVoice = (value: string) =>
		isVoiceList(value) || withoutVoiceCredit(value) === '';
	const lead = withoutVoiceCredit(second);
	if (matches(first)) {
		// In "Artist - Flower" the second word can just be a song title.
		if ((lead !== second && lead) || (third && singleVoice(third))) {
			return { artist: first, track: second };
		}
		return null;
	}
	if (
		lead &&
		lead !== second &&
		(matches(lead) || /^[/／]/.test(clean.slice(first.length).trim()))
	) {
		return { artist: lead, track: first };
	}
	if (third && hasTranslation) {
		const producer = withoutVoiceCredit(third);
		if (producer !== third && matches(producer)) {
			return { artist: producer, track: first };
		}
		if (
			singleVoice(third) ||
			producer !== third ||
			(/\[オリジナル\]$/.test(title) && /^(rin|len)$/i.test(third))
		) {
			return { artist: null, track: first };
		}
	}
	if (
		singleVoice(second) &&
		(/[ぁ-ヿ一-鿿]/.test(first) ||
			(/[ぁ-ヿ一-鿿]/.test(second) &&
				/^[/／]/.test(clean.slice(first.length).trim())))
	) {
		return { artist: null, track: first };
	}
	// A translated credit can name the producer even on a label's channel.
	if (
		third &&
		singleVoice(third) &&
		/[ぁ-ヿ一-鿿]/.test(second) &&
		!hasTranslation
	) {
		return { artist: first, track: second };
	}
	return null;
}
