import type { BaseState } from '@/core/types';
import type { ChannelInfo } from '@/core/content/util';
import * as MetadataFilter from '@web-scrobbler/metadata-filter';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '#/mocks/webextension-polyfill';
import coverSamples from './youtube-covers.json';
import originalSamples from '#/content/youtube-originals.json';

type PageMessage = Pick<MessageEvent<unknown>, 'data' | 'origin' | 'source'>;

const connector = {
	applyFilter: vi.fn<(filter: MetadataFilter.MetadataFilter) => void>(),
	getTrackInfo: vi.fn<() => BaseState>(),
	getArtistChannel: vi.fn<(url: string) => Promise<ChannelInfo | null>>(),
	injectScript: vi.fn(),
	onScriptEvent: vi.fn<(event: PageMessage) => void>(),
	onStateChanged: vi.fn(),
};

const youtubeOrigin = 'https://www.youtube.com';
let videoId: string;
let metadataId: string;
let title: string;
let description: string | undefined;
let channel: string | null;
let collaborationChannel: string | null;
let playerDetails:
	| {
			videoId: string;
			author: string;
			channelId?: string;
			shortDescription?: string;
	  }
	| undefined;
const findCollaborationChannel = vi.fn(() =>
	collaborationChannel ? { textContent: collaborationChannel } : null,
);

beforeEach(() => {
	vi.resetModules();
	vi.clearAllMocks();
	videoId = metadataId = 'El2ulWpN-pk';
	title = '曲名 / 原曲者';
	description = undefined;
	channel = collaborationChannel = null;
	playerDetails = undefined;
});

async function loadConnector({
	readYouTubeMusic = false,
	japaneseTitleOrder = true,
} = {}) {
	const util = await import('@/core/content/util');
	const getOption = vi.spyOn(util, 'getOption');
	getOption.mockImplementation(
		async (_, option) =>
			(option === 'japaneseTitleOrder' && japaneseTitleOrder) ||
			(readYouTubeMusic && option === 'enableGetTrackInfoFromYtMusic'),
	);

	vi.stubGlobal('Connector', connector);
	vi.stubGlobal('Util', util);
	vi.stubGlobal('MetadataFilter', MetadataFilter);
	vi.stubGlobal('window', {
		postMessage: (data: unknown, origin: string) => {
			queueMicrotask(() => {
				connector.onScriptEvent({
					data,
					origin,
					source: window,
				});
			});
		},
	});
	vi.stubGlobal('location', { origin: youtubeOrigin });
	vi.stubGlobal(
		'document',
		Object.assign(new EventTarget(), {
			querySelector: (selector: string) => {
				switch (selector) {
					case 'ytd-watch-metadata':
						return {
							getAttribute: () => metadataId,
							querySelector: findCollaborationChannel,
						};
					case '#movie_player':
						return {
							getPlayerResponse: () => ({
								videoDetails: playerDetails,
							}),
						};
					default:
						return null;
				}
			},
			querySelectorAll: (selector: string) => {
				switch (selector) {
					case '.html5-video-player .ytp-title-link':
						return [{ innerText: title }];
					case '#top-row .ytd-channel-name a':
						return channel ? [{ innerText: channel }] : [];
					case '#meta-contents #description':
						return description ? [{ innerText: description }] : [];
					case 'ytd-watch-flexy':
						return [{ getAttribute: () => videoId }];
					default:
						return [];
				}
			},
		}),
	);
	await import('@/connectors/youtube');
	await vi.waitFor(() => {
		expect(getOption).toHaveBeenCalledWith('YouTube', 'japaneseTitleOrder');
	});
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// Public watch-page metadata. The id identifies the source at youtu.be/<id>.
// Compare both fields after the same filters that run before scrobbling.
it.each([true, false])(
	'parses cover credits with Japanese title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		const [[filter]] = connector.applyFilter.mock.calls;
		for (const sample of coverSamples) {
			videoId = metadataId = sample.id;
			({ title, channel, description } = sample);
			const info = connector.getTrackInfo();
			expect
				.soft(
					{
						track: filter.filterField('track', info.track ?? ''),
						artist: filter.filterField('artist', info.artist ?? ''),
					},
					sample.id,
				)
				.toEqual({ track: sample.track, artist: sample.artist });
		}
	},
);

it.each([true, false])(
	'checks Japanese originals after connector filtering with title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		const [[filter]] = connector.applyFilter.mock.calls;
		const normalize = (value: string) => value.trim().normalize('NFC');
		const scores = new Map<
			string,
			{ videos: number; artist: number; track: number; both: number }
		>();
		const ids = new Set<string>();
		const misses: Record<string, string> = {};
		for (const sample of originalSamples) {
			const { id, kind, split } = sample;
			expect(ids.has(id), id).toBe(false);
			ids.add(id);
			videoId = metadataId = id;
			({ title, channel } = sample);
			const info = connector.getTrackInfo();
			const artist = normalize(
				filter.filterField('artist', info.artist ?? ''),
			);
			const track = normalize(
				filter.filterField('track', info.track ?? ''),
			);
			const matchArtist = artist === normalize(sample.artist);
			const matchTrack = track === normalize(sample.track);
			const key = `${split} / ${kind}`;
			const score = scores.get(key) ?? {
				videos: 0,
				artist: 0,
				track: 0,
				both: 0,
			};
			score.videos++;
			score.artist += Number(matchArtist);
			score.track += Number(matchTrack);
			score.both += Number(matchArtist && matchTrack);
			scores.set(key, score);
			if (!matchArtist && !matchTrack) {
				misses[id] = 'both';
			} else if (!matchArtist || !matchTrack) {
				misses[id] = matchArtist ? 'track' : 'artist';
			}
		}
		if (process.env.YOUTUBE_REPORT) {
			console.table(Object.fromEntries(scores));
		}
		// Score every row. Review changes to the exact set of missed fields,
		// including improvements, so equal totals cannot conceal regressions.
		expect(misses).toEqual({
			M2cckDmNLMI: 'track',
			'7JANm3jOb2k': 'artist',
			mwTmvdIeYnE: 'track',
			kKOkybfh9bE: 'artist',
			PdfdOhYVU40: 'artist',
			'1U7KFKO5GPo': 'artist',
			xxFkW3PCT5M: 'both',
			teSQphExzBU: 'artist',
			...(japaneseTitleOrder
				? { '51CH3dPaWXc': 'both', 'Eze6-eHmtJg': 'both' }
				: { lxx_nwm_8PU: 'both', yNw89sQOKas: 'both' }),
		});
	},
);

it('keeps HD inside song acronyms and removes a separate quality label', async () => {
	await loadConnector();
	const [[filter]] = connector.applyFilter.mock.calls;
	expect(filter.filterField('track', 'PHD')).toBe('PHD');
	expect(filter.filterField('track', 'ADHD')).toBe('ADHD');
	expect(filter.filterField('track', 'Song HD')).toBe('Song');
});

it('uses the ordinary channel or the song artist before looking up a player author', async () => {
	await loadConnector();
	channel = '鏑木ろこ / Kaburaki Roco【にじさんじ】';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: '鏑木ろこ',
		track: '曲名',
	});

	channel = null;
	collaborationChannel = 'Collaborating channel';
	title = 'Artist - Track';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Artist',
		track: 'Track',
	});
	expect(connector.injectScript).not.toHaveBeenCalled();
});

it('uses the direct channel link in the current video collaboration byline', async () => {
	await loadConnector();
	collaborationChannel = '鏑木ろこ / Kaburaki Roco【にじさんじ】';

	expect(connector.getTrackInfo()).toMatchObject({
		artist: '鏑木ろこ',
		track: '曲名',
	});
	expect(findCollaborationChannel).toHaveBeenCalledWith(
		expect.stringContaining('#attributed-channel-name a:is('),
	);
	expect(connector.injectScript).not.toHaveBeenCalled();
});

it.each([true, false])(
	'separates the trailing artist and preserves the song punctuation with Japanese title order %s (UmSQgsqDb5g)',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		title = '無重力で（ね！）- 惑世いと (Music Video)';
		channel = '惑世いと - wakuse ito';
		const trackInfo = connector.getTrackInfo();
		const [[filter]] = connector.applyFilter.mock.calls;

		expect(trackInfo).toMatchObject({
			artist: '惑世いと',
			track: '無重力で（ね！）',
		});
		expect(filter.filterField('track', trackInfo.track ?? '')).toBe(
			'無重力で（ね！）',
		);
		expect(
			filter.filterField('track', '無重力で（ね！）（Music Video）'),
		).toBe('無重力で（ね！）');
		expect(
			filter.filterField('track', '無重力で（ね！）（歌ってみた）'),
		).toBe('無重力で（ね！）');
	},
);

const performanceSamples = [
	{
		id: 'DPosy6tgCgc',
		title: 'ニセノカ - 高城みよ【Official Audio】',
		author: '高城みよ Miyo Takashiro',
		expected: {
			artist: '高城みよ',
			track: 'ニセノカ',
			artistIsCredited: true,
		},
	},
	{
		id: 'yuofx589Ynw',
		title: 'ゆらゆら帝国 / ゆらゆら帝国で考え中',
		author: 'standlock777',
		description:
			'"ゆらゆら帝国 Tour 2001" at 日比谷野外音楽堂 on 20.May,2001',
		expected: {
			artist: 'ゆらゆら帝国',
			track: 'ゆらゆら帝国で考え中',
			artistIsCredited: true,
		},
	},
	{
		id: '8bHnoEoobNY',
		title: '「わたしたちのオカルト」Music Video - NOMELON NOLEMON',
		author: 'ツミキ / NOMELON NOLEMON',
		expected: {
			artist: 'NOMELON NOLEMON',
			track: 'わたしたちのオカルト',
			artistIsCredited: true,
		},
	},
	{
		id: 'mZDAC5Sl2hw',
		// YouTube uses non-breaking spaces even within the series name.
		title: '星街すいせい\u00a0-\u00a0だって僕は\u00a0/\u00a0THE\u00a0FIRST\u00a0TAKE',
		author: 'THE FIRST TAKE',
		description:
			'「THE FIRST TAKE」は、一発撮りのパフォーマンスを鮮明に切り取るYouTubeチャンネル。',
		expected: {
			artist: '星街すいせい',
			track: 'だって僕は',
			artistIsCredited: true,
		},
	},
	{
		id: 'FLLYJMmmGsE',
		title: 'MV 「魚類による考古学」/ Shannon feat. GUMI',
		author: 'シャノン / Shannon Official',
		expected: {
			artist: 'シャノン',
			track: '魚類による考古学',
			artistIsCredited: true,
		},
	},
];

it.each([true, false])(
	'uses credited performers before channel defaults with Japanese title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		const [[filter]] = connector.applyFilter.mock.calls;
		for (const sample of performanceSamples) {
			videoId = metadataId = sample.id;
			({ title, author: channel, description } = sample);
			const info = connector.getTrackInfo();
			expect.soft(info, sample.id).toMatchObject(sample.expected);
			expect
				.soft(
					filter.filterField('artist', info.artist ?? ''),
					sample.id,
				)
				.toBe(sample.expected.artist);
			expect
				.soft(filter.filterField('track', info.track ?? ''), sample.id)
				.toBe(sample.expected.track);
		}
	},
);

it.each([
	['ep5rirX1yqo', 'YOASOBI - 群青  / THE FIRST TAKE', 'YOASOBI', '群青'],
	['MpYy6wwqxoo', 'LiSA - 紅蓮華 / THE FIRST TAKE', 'LiSA', '紅蓮華'],
	[
		'gtG9n7iuqas',
		'星街すいせい - Stellar Stellar / THE FIRST TAKE',
		'星街すいせい',
		'Stellar Stellar',
	],
])(
	'reads THE FIRST TAKE credits with or without the byline (%s)',
	async (id, videoTitle, artist, track) => {
		await loadConnector();
		videoId = metadataId = id;
		title = videoTitle;
		for (channel of [null, 'THE FIRST TAKE']) {
			expect(connector.getTrackInfo()).toMatchObject({
				artist,
				track,
				artistIsCredited: true,
			});
		}
	},
);

it('keeps separators within credits and only removes the show suffix', async () => {
	await loadConnector();
	title = 'r-906 & AC/DC – A\u00a0B - C ／ THE FIRST TAKE';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'r-906 & AC/DC',
		track: 'A B - C',
		artistIsCredited: true,
	});
	channel = 'Singer';
	title = 'A - B / Singer';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Singer',
		track: 'A - B',
		artistIsCredited: true,
	});
});

it.each([
	['3rN0hgnuKig', 'MV「死について」 / Shannon feat. GUMI', '死について'],
	[
		'XYHPQkEvK2M',
		'MV「アポロは宇宙を知らない」 / Shannon feat. GUMI',
		'アポロは宇宙を知らない',
	],
	[
		'wR8gMHnyz1w',
		'MV 「アンダーグラウンドと地生魚」 / Shannon feat. GUMI',
		'アンダーグラウンドと地生魚',
	],
	[
		'jMIz3MW7qZM',
		'MV「こわいものがみたい」/ Shannon feat. GUMI',
		'こわいものがみたい',
	],
])(
	'matches the producer to a bilingual MV channel (%s)',
	async (id, videoTitle, track) => {
		await loadConnector();
		videoId = metadataId = id;
		title = videoTitle;
		channel = 'シャノン / Shannon Official';
		expect(connector.getTrackInfo()).toMatchObject({
			artist: 'シャノン',
			track,
			artistIsCredited: true,
		});
	},
);

it('requires a matching alias before using the local name of an MV producer', async () => {
	await loadConnector();
	title = 'Official PV 『A / B』／Sample feat. 初音ミク';
	channel = 'レーベル / Label Official';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Sample feat. 初音ミク',
		track: 'A / B',
		artistIsCredited: true,
	});
	channel = 'サンプル / Sample Official';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'サンプル',
		track: 'A / B',
	});
	title = 'MV 「曲名」 / Sample feat. Guest';
	expect(connector.getTrackInfo().artist).toBe('Sample feat. Guest');
});

it('uses the player channel to confirm a producer when the byline is missing', async () => {
	await loadConnector();
	videoId = metadataId = 'FLLYJMmmGsE';
	title = 'MV 「魚類による考古学」/ Shannon feat. GUMI';
	playerDetails = { videoId, author: 'シャノン / Shannon Official' };
	expect(connector.getTrackInfo().artist).toBe('Shannon feat. GUMI');
	expect(connector.injectScript).toHaveBeenCalledWith(
		'connectors/youtube-dom-inject.js',
	);
	await import('@/connectors/youtube-dom-inject');
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'シャノン',
		track: '魚類による考古学',
		artistIsCredited: true,
	});
});

it.each([
	'MV 「曲名」',
	'Official PV 『曲名』 4K',
	'Music Video 「曲名」 (字幕付き)',
])(
	'leaves the channel artist editable when only a format label precedes the song: %s',
	async (videoTitle) => {
		await loadConnector();
		title = videoTitle;
		channel = 'Uploader';
		expect(connector.getTrackInfo()).toEqual({
			artist: 'Uploader',
			track: '曲名',
		});
	},
);

it('reads quoted MV credits before the channel loads and preserves punctuation', async () => {
	await loadConnector();
	title = '『A - B（ね！）』 Official MV / r-906';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'r-906',
		track: 'A - B（ね！）',
		artistIsCredited: true,
	});
	title = 'Artist「Music Video」';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Artist',
		track: 'Music Video',
	});
});

it.each([true, false])(
	'keeps human guests and ambiguous words in originals with Japanese title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		channel = '作曲者';
		for (const track of [
			'Flower',
			'夜 feat. suis',
			'空 feat. 初音ミク & Guest',
			'歌 (Acoustic Version)',
			'歌 / Live',
		]) {
			title = `作曲者 - ${track}`;
			expect.soft(connector.getTrackInfo(), title).toMatchObject({
				artist: '作曲者',
				track,
			});
		}
		title = '【LIVE】作曲者 / 楽曲';
		expect(connector.getTrackInfo()).toMatchObject({
			artist: '作曲者',
			track: '楽曲',
		});
		title = '歌 / 初音ミク';
		expect(connector.getTrackInfo()).toEqual({
			artist: '作曲者',
			track: '歌',
		});
	},
);

it('only uses a release heading that agrees with the song on the page', async () => {
	await loadConnector();
	channel = 'spitzclips';
	title = 'スピッツ / ロビンソン';
	description = '11th single 「ロビンソン」';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'スピッツ',
		track: 'ロビンソン',
	});
	channel = 'Kenshi Yonezu  米津玄師';
	title = '米津玄師 Kenshi Yonezu - KICKBACK';
	description = 'New Single「KICK BACK」2022.11.23 Release';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: '米津玄師',
		track: 'KICK BACK',
	});
	description = 'New Single「Other Song」';
	expect(connector.getTrackInfo().track).toBe('KICKBACK');
});

it('uses the current player description when a concert upload has a collapsed description', async () => {
	await loadConnector();
	const concert = performanceSamples[1];
	title = concert.title;
	channel = concert.author;
	playerDetails = {
		videoId,
		author: channel,
		shortDescription: concert.description,
	};
	await import('@/connectors/youtube-dom-inject');
	expect(connector.getTrackInfo()).toMatchObject(concert.expected);

	videoId = metadataId = 'WA3hL4hDx9c';
	title = 'ゆらゆら帝国 / 別の歌手';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: channel,
		track: 'ゆらゆら帝国',
	});
});

it('recognizes delimited live tags and credits on either side of a slash', async () => {
	await loadConnector();
	channel = 'Concert archive';
	for (const videoTitle of [
		'【LIVE】Band / Song',
		'Band／Song (Live at Budokan)',
		'Band - Song [Live 2001]',
	]) {
		title = videoTitle;
		expect.soft(connector.getTrackInfo(), title).toMatchObject({
			artist: 'Band',
			track: 'Song',
			artistIsCredited: true,
		});
	}
	title = 'Song / Band';
	description = 'Band live at Wembley';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Band',
		track: 'Song',
		artistIsCredited: true,
	});
	description = undefined;
	channel = 'Band';
	title = 'Song / Band【ライブ映像】';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Band',
		track: 'Song',
		artistIsCredited: true,
	});
});

it('does not infer a concert credit from an uploader mismatch, a song name or an unrelated tour', async () => {
	await loadConnector();
	channel = 'Uploader';
	title = 'Live and Let Die / Original';
	for (description of [
		undefined,
		'Another Artist Tour 2001',
		'Subscribe!\nOriginal Live at Wembley',
		'Live and Let Die Tour dates and tickets',
	]) {
		expect.soft(connector.getTrackInfo(), description).toEqual({
			artist: 'Uploader',
			track: 'Live and Let Die',
		});
	}
	title = '【歌ってみた】曲名 / 原曲者 (Live)';
	description = '原曲者 live at Wembley';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Uploader',
		track: '曲名',
	});
});

it.each([
	'(Official Audio)',
	'【OFFICIAL AUDIO】',
	'[Official Audio]',
	'（Official Audio）',
])('checks a trailing artist after removing %s', async (label) => {
	await loadConnector();
	channel = '歌手 Singer';
	title = `曲名（ね！） - 歌手${label}`;
	expect(connector.getTrackInfo()).toMatchObject({
		artist: '歌手',
		track: '曲名（ね！）',
		artistIsCredited: true,
	});
});

it('credits the cover singer of a quoted song (H4sEqC6Glo0)', async () => {
	await loadConnector();
	title = '『芽吹くとき / yonige』- covered by kaza';
	channel = 'Another uploader';

	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'kaza',
		track: '芽吹くとき',
		artistIsCredited: true,
	});
});

it('distinguishes title guesses from explicit credits', async () => {
	await loadConnector();
	channel = 'Publishing channel';
	title = 'Guessed artist - Song';
	expect(connector.getTrackInfo().artistIsCredited).toBeUndefined();
	title = 'Artist「Song」';
	expect(connector.getTrackInfo().artistIsCredited).toBe(true);
});

it('gets the stable publishing channel from the player for the specified video', async () => {
	await loadConnector();
	const id = `UC${'a'.repeat(22)}`;
	const firstUrl = `https://youtu.be/${videoId}`;
	playerDetails = { videoId, author: 'Uploader', channelId: id };
	await import('@/connectors/youtube-dom-inject');
	expect(await connector.getArtistChannel(firstUrl)).toEqual({
		id,
		label: 'Uploader',
	});
	videoId = 'WA3hL4hDx9c';
	expect(await connector.getArtistChannel(firstUrl)).toBeNull();
	const nextChannel = `UC${'b'.repeat(22)}`;
	playerDetails = {
		videoId,
		author: 'Collaborative uploader',
		channelId: nextChannel,
	};
	expect(
		await connector.getArtistChannel(`https://youtu.be/${videoId}`),
	).toEqual({
		id: nextChannel,
		label: 'Collaborative uploader',
	});
});

it.each([true, false])(
	'uses the credited artist from a bilingual channel with Japanese title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		title = '【歌ってみた】出来心 / 綿菓子かんろ';
		channel = 'Watakan Ch. 綿菓子かんろ';

		expect(connector.getTrackInfo()).toMatchObject({
			artist: '綿菓子かんろ',
			track: '出来心',
		});
	},
);

it('uses the artist channel when the slash credits the original singer', async () => {
	await loadConnector();
	title = '【歌ってみた】出来心 / 原曲者';
	channel = 'Watakan Ch. 綿菓子かんろ';

	expect(connector.getTrackInfo()).toMatchObject({
		artist: '綿菓子かんろ',
		track: '出来心',
	});
	expect(connector.getTrackInfo().artistIsCredited).toBeUndefined();
});

it.each([true, false])(
	'leaves ordinary song titles intact with Japanese title order %s',
	async (japaneseTitleOrder) => {
		await loadConnector({ japaneseTitleOrder });
		channel = 'Record label';
		for (const track of [
			'Take Cover',
			'Cover Me Up',
			'Under Cover of Darkness',
			'Covered in Rain',
			'Undercover',
			'Song (Live Version)',
			'THE FIRST TAKE',
		]) {
			title = `Artist - ${track}`;
			expect
				.soft(connector.getTrackInfo(), title)
				.toMatchObject({ artist: 'Artist', track });
		}
	},
);

it('keeps a confirmed credit ahead of the channel and treats guesses as editable', async () => {
	await loadConnector();
	channel = 'Label';
	title = 'Song / 原曲者 (Cover)';
	description = 'Original vocals: 原曲者\nMix: Producer';
	expect(connector.getTrackInfo()).toMatchObject({
		track: 'Song',
		artist: 'Label',
	});
	expect(connector.getTrackInfo().artistIsCredited).toBeUndefined();

	description = '■Vocal\n原曲者';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: '原曲者',
		artistIsCredited: true,
	});
	title = 'Song / 原曲者 (covered by Singer A & Singer B)';
	expect(connector.getTrackInfo()).toMatchObject({
		track: 'Song',
		artist: 'Singer A & Singer B',
		artistIsCredited: true,
	});
});

it('does not replace distributor metadata with credits from the video title', async () => {
	await loadConnector();
	title = 'Song / Original (covered by Someone)';
	channel = 'Uploader';
	description =
		'Provided to YouTube by Distributor\nReleased song · Released artist\nAlbum\nAuto-generated by YouTube.';
	expect(connector.getTrackInfo()).toMatchObject({
		artist: 'Released artist',
		track: 'Released song',
		album: 'Album',
		artistIsCredited: true,
	});
});

it('handles cover credits before the channel has loaded', async () => {
	await loadConnector();
	for (const [videoTitle, track, artist] of [
		[
			'Honey♡Come!! - 小倉唯 // covered by 電信柱ちゃん',
			'Honey♡Come!!',
			'電信柱ちゃん',
		],
		[
			"Runnin' - BIM feat. kZm, SIRUP (Cover) / KMNZ LITA",
			"Runnin'",
			'KMNZ LITA',
		],
		[
			'ももいろの鍵 / いよわ (cover) - ver.日南めい',
			'ももいろの鍵',
			'日南めい',
		],
		[
			'きみも悪い人でよかった covered by 卯月コウ 魔界ノりりむ',
			'きみも悪い人でよかった',
			'卯月コウ 魔界ノりりむ',
		],
		['AC/DC - Back in Black (Cover by Duo)', 'Back in Black', 'Duo'],
		['YOASOBI - アイドル (Cover by Singer)', 'アイドル', 'Singer'],
		['Artist - Take Cover (cover by Singer)', 'Take Cover', 'Singer'],
		[
			'無重力で（ね！） / r-906 covered by 歌手',
			'無重力で（ね！）',
			'歌手',
		],
		['Original - Song (covered by (G)I-DLE)', 'Song', '(G)I-DLE'],
	]) {
		title = videoTitle;
		expect.soft(connector.getTrackInfo(), title).toMatchObject({
			track,
			artist,
			artistIsCredited: true,
		});
	}
	expect(connector.injectScript).not.toHaveBeenCalled();
});

it.each([
	...performanceSamples,
	{
		title: 'DECO*27 - ラビットホール feat. 初音ミク',
		author: 'DECO*27',
		expected: {
			artist: 'DECO*27',
			track: 'ラビットホール',
			artistIsCredited: true,
		},
	},
	{
		title: '神っぽいな / ピノキオピー feat. 初音ミク',
		author: 'ピノキオピー',
		expected: {
			artist: 'ピノキオピー',
			track: '神っぽいな',
			artistIsCredited: true,
		},
	},
	{
		title: 'ムーンライト / 星街すいせい covered by ReGLOSS 【歌ってみた / hololive DEV_IS】',
		author: 'hololive ReGLOSS',
		expected: {
			track: 'ムーンライト',
			artist: 'ReGLOSS',
			artistIsCredited: true,
		},
	},
	{
		title: 'モエチャッカファイア / 弌誠 歌ってみた【Gero】',
		author: 'Gero Channel',
		expected: { track: 'モエチャッカファイア', artist: 'Gero' },
	},
	{
		title: '無重力で（ね！）- 惑世いと (Music Video)',
		author: '惑世いと - wakuse ito',
		expected: {
			track: '無重力で（ね！）',
			artist: '惑世いと',
			artistIsCredited: true,
		},
	},
	{
		title: 'Song - Live Version',
		author: 'Official Artist Name',
		expected: {
			track: 'Song - Live Version',
			artist: 'Official Artist Name',
		},
	},
])('handles YouTube Music metadata for "$title"', async (sample) => {
	await loadConnector({ readYouTubeMusic: true });
	channel = sample.author;
	const fetch = vi.fn().mockResolvedValue({
		json: async () => ({
			videoDetails: {
				title: sample.title,
				author: sample.author,
				shortDescription:
					'description' in sample ? sample.description : undefined,
				musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
			},
		}),
	});
	vi.stubGlobal('fetch', fetch);
	connector.getTrackInfo();
	await vi.waitFor(() => {
		expect(connector.getTrackInfo()).toMatchObject(sample.expected);
	});
	expect(connector.getTrackInfo().artistIsCredited).toBe(
		sample.expected.artistIsCredited,
	);
});

it('uses only the current video player author when the byline has no channel link', async () => {
	await loadConnector();
	playerDetails = { videoId, author: 'First uploader' };
	expect(connector.getTrackInfo().artist).toBeNull();
	expect(connector.injectScript).toHaveBeenCalledWith(
		'connectors/youtube-dom-inject.js',
	);
	await import('@/connectors/youtube-dom-inject');
	expect(connector.getTrackInfo().artist).toBe('First uploader');

	videoId = 'WA3hL4hDx9c';
	collaborationChannel = 'Stale byline';
	expect(connector.getTrackInfo().artist).toBeNull();
	await Promise.resolve();
	expect(connector.onStateChanged).toHaveBeenCalledTimes(1);

	playerDetails = { videoId, author: 'Second uploader' };
	expect(connector.getTrackInfo().artist).toBeNull();
	await Promise.resolve();
	expect(connector.getTrackInfo().artist).toBe('Second uploader');
	expect(connector.onStateChanged).toHaveBeenCalledTimes(2);
});
