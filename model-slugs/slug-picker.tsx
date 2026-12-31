// The model picker with slugs, in place of Pi Roam's own (the token `ModelPicker`): the same props, looks and
// `data-providers-*` marks, each row with its model's slug, and a slug that isn't listed offered above the list.
//
// Offers are buttons above the list and no items of it: Enter picks the list's first match, so an offer is taken only
// by a press, by Tab and Enter, or by Enter while nothing listed matches.

import {
	announce,
	Button,
	Dropdown,
	type DropdownRootChangeEventReason,
	SearchableDropdown,
	type SearchableDropdownRootChangeEventReason,
	Skeleton,
	Text,
} from "@earendil-works/elanor-react";
import { map, num } from "@earendil-works/pi-roam/v1";
import { type ModelChoice, THINKING_LEVELS, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { type ModelInfo, ModelProvider, type ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	AddThing,
	CheckIcon,
	ErrorLine,
	plugin,
	RowSheet,
	SmartToyIcon,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	usePopup,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { ModelPickerProps, ModelPickerVariant } from "@earendil-works/pi-roam/v1/web/providers";
import { memo, type ReactNode, type RefObject, useImperativeHandle, useMemo, useRef, useState } from "react";
import { messages } from "./messages.ts";
import { type ListedModel, modelGroups, searchedModels } from "./model-search.ts";
import styles from "./slug-picker.module.css";
import { useTypedSlug } from "./use-typed-slug.ts";

/** When a model of each provider was last picked here, by provider id. */
const RecentPicks = plugin("ankit.model-slugs").pageSlot("recent-picks", {
	initial: {} as Record<string, number>,
	stored: { version: 1, schema: map(num()) },
});

/** The level of a first choice, as in Pi Roam's own picker. */
const FIRST_LEVEL: ThinkingLevel = "medium";
const SHORT_LEVELS: Partial<Record<ThinkingLevel, string>> = { minimal: "min", medium: "med" };
const TOUCH = "(pointer: coarse)";

type Chosen = { readonly info: ModelInfo; readonly providerName: string } | undefined;

/** The picker once its models are there and it can change the choice. */
type Picking = Omit<ModelPickerProps, "models" | "onChange" | "variant"> & {
	readonly models: readonly ProviderRows[];
	readonly onChange: (choice: ModelChoice) => void;
	readonly variant: ModelPickerVariant;
	readonly chosen: Chosen;
};

export function SlugPicker({ variant = "field", ...props }: ModelPickerProps) {
	const { t } = useMessages(messages);
	const { models, value, onChange } = props;
	if (models === undefined) return <Loading variant={variant} />;
	const row = models.find(({ provider }) => provider === value?.provider);
	const info = row?.models.find(({ model }) => model === value?.model);
	const chosen: Chosen = row && info && { info, providerName: row.name };
	// A model that isn't offered may reason: nothing says it doesn't.
	const thinks = value !== null && (chosen?.info.reasoning ?? true);
	if (onChange !== undefined) {
		const picking: Picking = { ...props, models, onChange, variant, chosen };
		const level = thinks ? <LevelPicker {...picking} value={value} /> : null;
		if (variant !== "rows") {
			return (
				<Parts state="pick" variant={variant}>
					<ModelPopover {...picking} />
					{level}
				</Parts>
			);
		}
		return (
			<>
				<ModelSetting {...picking} />
				{level === null ? null : <ValueRow control={level} label={t("thinking")} />}
			</>
		);
	}
	const model = <ChosenModel chosen={chosen} none={t("noModel")} value={value} variant={variant} />;
	const level = thinks ? runsAt(value.thinking, chosen) : undefined;
	if (variant === "rows") {
		return (
			<>
				<ValueRow label={t("model")} value={model} />
				{level === undefined ? null : <ValueRow label={t("thinking")} value={level} />}
			</>
		);
	}
	if (value === null && models.every((each) => each.models.length === 0))
		return variant === "ghost" ? null : <Text data-providers-picker="none">{t("noProviders")}</Text>;
	return (
		<Parts state="read" variant={variant}>
			<span className={`${partClass("model", variant)} ${styles.plain}`} data-providers-picker="read">
				{model}
			</span>
			{level === undefined ? null : (
				<span className={`${partClass("level", variant)} ${styles.plain}`} data-providers-picker="read">
					<Level level={level} />
				</span>
			)}
		</Parts>
	);
}

/** The two parts: a named group in a form, by themselves in a toolbar, which lays them out. */
function Parts(props: { state: "loading" | "read" | "pick"; variant: ModelPickerVariant; children: ReactNode }) {
	const { t } = useMessages(messages);
	if (props.variant === "ghost") return props.children;
	return (
		<fieldset
			aria-busy={props.state === "loading" || undefined}
			aria-label={t("model")}
			className={styles.picker}
			data-providers-picker={props.state}
		>
			{props.children}
		</fieldset>
	);
}

function Loading({ variant }: { readonly variant: ModelPickerVariant }) {
	const { t } = useMessages(messages);
	return (
		<Parts state="loading" variant={variant}>
			<Skeleton className={styles.model}>
				<Button className={partClass("model", variant)} data-providers-picker="loading" inert {...looks(variant)}>
					{t("loading")}
				</Button>
			</Skeleton>
		</Parts>
	);
}

const looks = (variant: ModelPickerVariant) =>
	variant === "field" ? ({} as const) : ({ variant: "ghost", density: "compact" } as const);

const partClass = (part: "model" | "level", variant: ModelPickerVariant) =>
	variant === "rows" ? styles.settings! : `${styles[part]} ${variant === "ghost" ? styles.toolbar : ""}`;

/** The choice as text: its model and provider, the slug of one not offered, or `none`. */
function ChosenModel(props: { chosen: Chosen; value: ModelChoice | null; none: string; variant: ModelPickerVariant }) {
	const { t } = useMessages(messages);
	const { chosen, value, none, variant } = props;
	// The composer says itself why a model isn't available.
	const gone = value !== null && chosen === undefined && variant !== "ghost";
	const aside = gone ? t("notAvailable") : chosen && `(${chosen.providerName})`;
	return (
		<span className={styles.chosen} data-providers-gone={gone ? "" : undefined}>
			{gone ? <WarningIcon aria-hidden="true" /> : null}
			<span className={styles.name} data-providers-name="">
				{value === null ? none : (chosen?.info.name ?? value.model)}
			</span>
			{aside === undefined ? null : <span className={styles.aside}>{aside}</span>}
		</span>
	);
}

/** In settings: a popover at the row's end, on a phone a sheet, which stays open if the window widens. */
function ModelSetting(props: Picking) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [open, setOpen] = useState(false);
	if (!narrow && !open) return <ValueRow control={<ModelPopover {...props} />} label={t("model")} />;
	return (
		<>
			<ValueRow
				data={{ "data-providers-model-trigger": "", "data-providers-picker": "pick" }}
				label={t("model")}
				onChoose={() => setOpen(true)}
				value={<ChosenModel {...props} none={t("chooseModel")} />}
			/>
			{open ? <ModelSheet {...props} onClose={() => setOpen(false)} /> : null}
		</>
	);
}

function ModelSheet({ onClose, ...props }: Picking & { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	// The sheet's own close, once it is drawn.
	const close = useRef(onClose);
	const list = useModelList(props, () => close.current());
	return (
		<RowSheet
			Icon={SmartToyIcon}
			line={<ChosenModel {...props} none={t("noModel")} />}
			onClose={onClose}
			title={t("model")}
		>
			{(sheet) => {
				close.current = sheet.close;
				return (
					<div className={styles.sheet} data-providers-models="">
						<SearchableDropdown.Root {...list.root} inline inputValue={list.query} open>
							<ModelList list={list} />
						</SearchableDropdown.Root>
					</div>
				);
			}}
		</RowSheet>
	);
}

function ModelPopover(props: Picking) {
	const { t } = useMessages(messages);
	const { variant, value, returnFocus, addProvidersAt } = props;
	const popup = usePopup();
	const focus = useFocusAfter(returnFocus);
	// An open from code has no tap to go by: on a touch screen it leaves the search, and so the keyboard, alone.
	const [tapped, setTapped] = useState(false);
	const [addingProvider, setAddingProvider] = useState(false);
	const list = useModelList(props, (picked, byItem) => {
		if (picked !== undefined) focus.say(t("pickedModel", picked.name, picked.provider));
		// An item closes the list itself.
		if (byItem || !popup.open) return;
		popup.onOpenChange(false);
		focus.closed("item-press");
	});
	const { opened } = list;
	useImperativeHandle(props.ref, () => ({
		open: () => {
			setTapped(matchMedia(TOUCH).matches);
			opened();
			popup.onOpenChange(true);
		},
	}));
	return (
		<>
			<SearchableDropdown.Root
				{...list.root}
				onOpenChange={(open, details) => {
					if (open) {
						setTapped(false);
						opened();
					}
					popup.onOpenChange(open, details);
					if (!open) focus.closed(details.reason);
				}}
				open={popup.open}
			>
				<SearchableDropdown.Trigger
					{...looks(variant)}
					aria-label={t("model")}
					className={partClass("model", variant)}
					data-providers-model-trigger=""
					data-providers-picker="pick"
					ref={focus.trigger}
				>
					<ChosenModel chosen={props.chosen} none={t("chooseModel")} value={value} variant={variant} />
					{variant === "ghost" ? null : <SearchableDropdown.Icon />}
				</SearchableDropdown.Trigger>
				<SearchableDropdown.Portal>
					<SearchableDropdown.Positioner>
						<SearchableDropdown.Popup
							aria-label={t("chooseModel")}
							data-providers-models=""
							finalFocus={focus.finalFocus}
							initialFocus={tapped ? focus.popup : undefined}
							onFocus={tapped ? (event) => event.preventBaseUIHandler() : undefined}
							ref={focus.popup}
						>
							<ModelList
								addProvider={
									addProvidersAt === undefined
										? undefined
										: () => {
												popup.onOpenChange(false);
												setAddingProvider(true);
											}
								}
								list={list}
							/>
						</SearchableDropdown.Popup>
					</SearchableDropdown.Positioner>
				</SearchableDropdown.Portal>
			</SearchableDropdown.Root>
			{addingProvider && addProvidersAt !== undefined ? (
				<AddThing
					kind={ModelProvider}
					onAdded={() => setAddingProvider(false)}
					onClose={() => setAddingProvider(false)}
					workspace={addProvidersAt}
				/>
			) : null}
		</>
	);
}

type Picked = { readonly name: string; readonly provider: string };

/**
 * The list's state. `done` runs after a pick: with the model if the choice changed, and whether an item was picked (it
 * closes the list itself, a button doesn't).
 */
function useModelList(
	{ models, value, onChange, onNone }: Picking,
	done: (picked: Picked | undefined, byItem: boolean) => void,
) {
	const [query, setQuery] = useState("");
	const [recent, setRecent] = usePageSlot(RecentPicks);
	// The order when the list opened: a pick doesn't move the groups under the pointer.
	const [order, setOrder] = useState(recent);
	const current = value?.provider;
	const groups = useMemo(() => modelGroups(models, order, current), [models, order, current]);
	const all = useMemo(() => groups.flatMap((group) => group.models), [groups]);
	const searched = useMemo(() => searchedModels(groups, query), [groups, query]);
	const isChosen = ({ provider, info }: ListedModel) => provider === value?.provider && info.model === value.model;
	const pick = ({ provider, providerName, info }: ListedModel, byItem: boolean) => {
		const changed = value?.provider !== provider || value.model !== info.model;
		if (changed) onChange({ provider, model: info.model, thinking: value?.thinking ?? FIRST_LEVEL });
		setRecent((before) => ({ ...before, [provider]: Date.now() }));
		done(changed ? { name: info.name, provider: providerName } : undefined, byItem);
	};
	const typed = useTypedSlug({ models, query, matches: (searched ?? all).length }, (provider, model) => {
		const listed = all.find((each) => each.provider === provider && each.info.model === model);
		if (listed !== undefined) pick(listed, false);
	});
	return {
		query,
		groups,
		searched,
		typed,
		none: onNone && {
			chosen: value === null,
			pick: () => {
				typed.cancel();
				if (value !== null) onNone();
				done(undefined, false);
			},
		},
		opened: () => {
			setQuery("");
			setOrder(recent);
		},
		root: {
			items: all,
			filteredItems: searched ?? all,
			isItemEqualToValue: (a: ListedModel, b: ListedModel) => a.key === b.key,
			itemToStringLabel: (each: ListedModel) => each.info.name,
			// Enter takes the first match.
			autoHighlight: true,
			onInputValueChange: setQuery,
			value: all.find(isChosen) ?? null,
			onValueChange: (next: ListedModel | null) => {
				if (next === null) return;
				typed.cancel();
				pick(next, true);
			},
		},
	};
}

function ModelList(props: { list: ReturnType<typeof useModelList>; addProvider?: (() => void) | undefined }) {
	const { t } = useMessages(messages);
	const { groups, searched, typed, none } = props.list;
	if (groups.length === 0) {
		return (
			<div className={styles.none} data-providers-no-models="">
				<Text>{t("noModelsHere")}</Text>
				{props.addProvider === undefined ? null : (
					<Button data-providers-add-provider="" hierarchy="secondary" onClick={props.addProvider}>
						{t("addProvider")}
					</Button>
				)}
			</div>
		);
	}
	const { offers } = typed;
	const nothing = searched?.length === 0;
	return (
		<>
			<SearchableDropdown.InputGroup>
				<SearchableDropdown.Input
					aria-label={t("search")}
					autoCapitalize="none"
					autoCorrect="off"
					data-providers-search=""
					onKeyDown={(event) => {
						if (event.key !== "Enter" || !nothing || offers.length === 0 || event.nativeEvent.isComposing) return;
						event.preventDefault();
						event.preventBaseUIHandler();
						void typed.add(offers[0]!);
					}}
					placeholder={t("search")}
					spellCheck={false}
				/>
			</SearchableDropdown.InputGroup>
			{typed.error === undefined ? null : (
				<div className={styles.said} data-model-slugs-error="">
					<ErrorLine text={typed.error} />
				</div>
			)}
			{none === undefined ? null : (
				<div className={styles.offers}>
					<button className={styles.above} data-providers-no-model="" onClick={none.pick} type="button">
						{t("noModelChosen")}
						{none.chosen ? <CheckIcon /> : null}
					</button>
				</div>
			)}
			{offers.length === 0 && typed.adding === undefined ? null : (
				<div aria-busy={typed.adding !== undefined} className={styles.offers} data-model-slugs-offers="">
					{typed.adding === undefined ? null : (
						<button className={styles.above} disabled type="button">
							<span className={styles.use}>{t("adding", typed.adding)}</span>
						</button>
					)}
					{(typed.adding === undefined ? offers : []).map((offer, at) => (
						<button
							className={styles.above}
							data-first={nothing && at === 0 ? "" : undefined}
							data-model-slugs-use={offer.slug}
							key={`${offer.provider} ${offer.slug}`}
							onClick={() => void typed.add(offer)}
							type="button"
						>
							<span className={styles.use}>{t("useSlug", offer.slug)}</span>
							<span className={styles.provider}>{offer.providerName}</span>
						</button>
					))}
				</div>
			)}
			{offers.length > 0 || typed.adding !== undefined ? null : (
				<SearchableDropdown.Empty>{t("noneFound")}</SearchableDropdown.Empty>
			)}
			<SearchableDropdown.List aria-label={t("models")}>
				{searched !== undefined
					? searched.map((model) => <ModelRow key={model.key} model={model} />)
					: groups.map(({ provider, name, models }) => (
							<SearchableDropdown.Group data-providers-group={provider} key={provider}>
								<SearchableDropdown.GroupLabel>{name}</SearchableDropdown.GroupLabel>
								{models.map((model) => (
									<ModelRow key={model.key} model={model} />
								))}
							</SearchableDropdown.Group>
						))}
			</SearchableDropdown.List>
		</>
	);
}

/** Memoized: a long list draws only the rows a keystroke brings. */
const ModelRow = memo(function ModelRow({ model }: { readonly model: ListedModel }) {
	const { info, providerName } = model;
	return (
		<SearchableDropdown.Item className={styles.row} data-providers-model={info.model} value={model}>
			<span className={styles.words}>
				<span>{info.name}</span>
				{info.name === info.model ? null : (
					<span className={styles.slug} data-model-slug="" title={info.model}>
						{info.model}
					</span>
				)}
			</span>
			<span className={styles.provider}>{providerName}</span>
			<SearchableDropdown.ItemIndicator data-providers-check="" />
		</SearchableDropdown.Item>
	);
});

const levelsOf = (chosen: Chosen) => chosen?.info.thinkingLevels ?? THINKING_LEVELS;

/** The level a choice of `level` runs at: itself, else the next higher one the model has, else its highest. */
function runsAt(level: ThinkingLevel, chosen: Chosen): ThinkingLevel {
	const levels = levelsOf(chosen);
	const from = THINKING_LEVELS.indexOf(level);
	return levels.find((each) => THINKING_LEVELS.indexOf(each) >= from) ?? levels.at(-1) ?? "off";
}

function LevelPicker({ chosen, value, onChange, returnFocus, variant }: Picking & { readonly value: ModelChoice }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const focus = useFocusAfter(returnFocus);
	const shown = runsAt(value.thinking, chosen);
	return (
		<Dropdown.Root
			onOpenChange={(open, details) => {
				popup.onOpenChange(open, details);
				if (!open) focus.closed(details.reason);
			}}
			onValueChange={(next) => {
				if (next === null || next === shown) return;
				onChange({ ...value, thinking: next });
				focus.say(t("pickedLevel", next));
			}}
			open={popup.open}
			value={shown}
		>
			<Dropdown.Trigger
				{...looks(variant)}
				aria-label={t("thinkingLevel")}
				className={partClass("level", variant)}
				data-providers-picker="pick"
				data-providers-thinking=""
				ref={focus.trigger}
			>
				<Dropdown.Value>{(level: ThinkingLevel) => <Level level={level} />}</Dropdown.Value>
				{variant === "ghost" ? null : <Dropdown.Icon />}
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup data-providers-levels="" finalFocus={focus.finalFocus} ref={focus.popup}>
						<Dropdown.List>
							{levelsOf(chosen).map((level) => (
								<Dropdown.Item data-providers-level={level} key={level} value={level}>
									<Dropdown.ItemText>{level}</Dropdown.ItemText>
									<Dropdown.ItemIndicator data-providers-check="" />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

function Level({ level }: { readonly level: ThinkingLevel }) {
	const short = SHORT_LEVELS[level];
	if (short === undefined) return level;
	return (
		<>
			<span className={styles.long}>{level}</span>
			<span className={styles.short}>{short}</span>
		</>
	);
}

/**
 * Where the focus goes as a list closes. With `returnFocus`, a pick, Escape and the trigger send it there, and the pick
 * is said at the trigger; without, it returns to the trigger by itself.
 */
function useFocusAfter(returnFocus: (() => void) | undefined) {
	const trigger: RefObject<HTMLButtonElement | null> = useRef(null);
	const popup: RefObject<HTMLDivElement | null> = useRef(null);
	return {
		trigger,
		popup,
		say: (text: string) => {
			if (returnFocus !== undefined && trigger.current !== null) announce(text, trigger.current);
		},
		// After the list's own focus of what was pressed, and before the next key: one typed at once isn't lost.
		closed: (reason: SearchableDropdownRootChangeEventReason | DropdownRootChangeEventReason) => {
			if (returnFocus === undefined) return;
			if (reason === "item-press" || reason === "escape-key" || reason === "trigger-press")
				queueMicrotask(returnFocus);
		},
		// Once the list is gone: a focus that moved elsewhere on purpose stays there.
		finalFocus:
			returnFocus === undefined
				? undefined
				: (): false => {
						const at = document.activeElement;
						const nowhere = (at === null || at === document.body) && getSelection()?.isCollapsed !== false;
						if (nowhere || popup.current?.contains(at)) returnFocus();
						return false;
					},
	};
}
