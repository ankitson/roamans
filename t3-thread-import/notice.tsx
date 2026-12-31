// What the source app showed people beside the conversation (an error, a stop, a compaction), as a quiet line.

import { Stack, Text } from "@earendil-works/elanor-react";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./notice.module.css";
import type { NoticeData } from "./own.ts";

export function Notice({ entry: { data } }: EntryRendererProps<NoticeData>) {
	return (
		<Stack className={styles.notice} data-t3-thread-import-notice="" gap="xxSmall">
			<Text>{data.title}</Text>
			{data.text === "" ? null : <Text>{data.text.length > 600 ? `${data.text.slice(0, 600)}…` : data.text}</Text>}
		</Stack>
	);
}
