// Keep "Live and Let Die" and "Live Version" intact. Only a delimited
// performance label is a hint about the order of a title.
const liveTag =
	/[【［[(（]\s*(?:live(?:\s+(?:at|from|in)\s+[^】］\])）]+|\s+\d{4})?|ライブ映像|ライヴ映像|现场版|現場版)\s*[】］\])）]/i;
const separator = /／|\s+(?:\/|[-–—]+)\s+/;

function comparable(text: string) {
	return text.normalize('NFKC').trim().toLowerCase();
}

/** A show heading names its performer. Ignore tour adverts buried in the description. */
function namesPerformer(heading: string, name: string) {
	if (!heading.startsWith(name)) {
		return false;
	}
	return /^[\s"”」』]*(?:(?:world\s+)?tour\s+\d{4}\b|live\s+(?:at|in|from)\s+\S|(?:ライブ|ライヴ)ツアー\s*\d{4})/i.test(
		heading.slice(name.length),
	);
}

/**
 * Resolve a two-part concert title without treating the uploader as the band.
 * A matching show credit can disambiguate either order, even for ordinary
 * uploads of old concerts that were never streamed on YouTube.
 */
export function parseYouTubeLive(
	title: string,
	channelArtist: string | null,
	description: string | null,
) {
	const untagged = title.replace(liveTag, '');
	const hasLabel = untagged !== title;
	if (!hasLabel && !description) {
		return null;
	}
	const parts = untagged.split(separator);
	if (parts.length !== 2) {
		return null;
	}
	const [left, right] = parts.map((part) => part.trim());
	if (!left || !right) {
		return null;
	}
	const heading = comparable(description?.split('\n', 1)[0] ?? '').replace(
		/^["“「『]\s*/,
		'',
	);
	const first = comparable(left);
	const second = comparable(right);
	const firstNamed = namesPerformer(heading, first);
	const secondNamed = namesPerformer(heading, second);
	if (firstNamed === secondNamed && !hasLabel) {
		return null;
	}
	const trackFirst =
		firstNamed !== secondNamed
			? secondNamed
			: second === comparable(channelArtist ?? '');
	return {
		artist: trackFirst ? right : left,
		track: trackFirst ? left : right,
		artistIsCredited: true,
	};
}
