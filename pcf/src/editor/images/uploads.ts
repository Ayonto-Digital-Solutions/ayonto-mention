/**
 * Files on their way into the text.
 *
 * A file that is being stored is no part of the document. It stands beside it,
 * at the place its image will come to, and so nothing half done is ever saved,
 * and whoever goes on writing writes an ordinary text. The place moves along
 * with what is written in front of it.
 *
 * Files are stored one after the other, in the order they came in: ten photos at
 * once would take every line there is, and none would be done any sooner.
 */
import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";

import { imageName } from "../../domain/imageFile";
import type { ImageAvailability, ImageService } from "../../domain/imageTypes";
import { focused } from "../fieldState";
import { isLocked } from "../lock";
import { canAddImages, imageConfig } from "./config";
import type { ImageFailure, ImageStrings } from "./config";
import { writingImage } from "./writing";

/** More files at once are not taken: a folder of photos dropped here is a slip. */
export const MAX_FILES_AT_ONCE = 10;

/** How often it is looked whether an input method is done, and how many times. */
const COMPOSING_WAIT_MS = 100;
/** Five seconds: some keyboards keep a word open until the next one, and a file must not wait for that. */
const COMPOSING_WAITS = 50;

/** Stands for the identifier of an image there is none for yet. */
const ANY_IMAGE = "00000000-0000-0000-0000-000000000000";

type Phase = "waiting" | "uploading" | { readonly failed: ImageFailure };

interface Pending {
    readonly key: number;
    readonly name: string;
    /** Null once there is nothing left to do with it. */
    readonly file: Blob | null;
    readonly at: number;
    readonly phase: Phase;
}

const add = StateEffect.define<readonly Pending[]>();
const setPhase = StateEffect.define<{ readonly key: number; readonly phase: Phase; readonly at?: number }>();
/** Takes one away: its image is in the text, somebody cancelled it, or has read what went wrong. */
const remove = StateEffect.define<number>();

let lastKey = 0;

function pendingOf(name: string, file: Blob | null, at: number, phase: Phase): Pending {
    lastKey++;
    return { key: lastKey, name, file, at, phase };
}

function isFailed(phase: Phase): phase is { readonly failed: ImageFailure } {
    return typeof phase === "object";
}

class UploadWidget extends WidgetType {
    constructor(
        private readonly item: Pending,
        private readonly strings: ImageStrings,
    ) {
        super();
    }

    override eq(other: UploadWidget): boolean {
        return other.item.key === this.item.key && other.item.phase === this.item.phase;
    }

    override toDOM(view: EditorView): HTMLElement {
        const box = document.createElement("span");
        box.className = "cm-ay-upload";
        box.dataset.key = this.item.key.toString();
        const text = document.createElement("span");
        text.className = "cm-ay-upload-text";
        const button = document.createElement("input");
        button.type = "button";
        button.className = "cm-ay-upload-button";
        button.addEventListener("click", () => {
            end(view, this.item.key);
        });
        box.append(text, button);
        this.fill(box);
        return box;
    }

    /** Changed in place, so that the button keeps the focus somebody gave it. */
    override updateDOM(box: HTMLElement): boolean {
        if (box.dataset.key !== this.item.key.toString()) {
            return false;
        }
        this.fill(box);
        return true;
    }

    /** The button is no part of the text, and what is done with it is no input. */
    override ignoreEvent(): boolean {
        return true;
    }

    private fill(box: HTMLElement): void {
        const { item, strings } = this;
        const [text, button] = Array.from(box.children);
        if (text === undefined || !(button instanceof HTMLInputElement)) {
            return;
        }
        box.dataset.state = isFailed(item.phase) ? "failed" : item.phase;
        text.textContent = spoken(item, strings);
        if (isFailed(item.phase)) {
            button.value = strings.dismiss;
            button.setAttribute("aria-label", strings.dismissFailure(item.name));
        } else {
            button.value = strings.cancel;
            button.setAttribute("aria-label", strings.cancelUpload(item.name));
        }
    }
}

function spoken({ name, phase }: Pending, strings: ImageStrings): string {
    if (isFailed(phase)) {
        return strings.failed(name, phase.failed);
    }
    return phase === "waiting" ? strings.waiting(name) : strings.uploading(name);
}

/**
 * Where the sentence about a failure stands. An image that cannot stand at a
 * place may have been meant for the middle of an address, which is hidden, and
 * the sentence would be hidden with it.
 */
function placeOfFailure(state: EditorState, at: number, reason: ImageFailure): number {
    return reason === "not-here" ? state.doc.lineAt(at).to : at;
}

/** What stands beside the document of a state, in the order it was added. */
export const pendingImages = StateField.define<readonly Pending[]>({
    create: () => [],
    update(value, transaction) {
        let next = value;
        if (transaction.docChanged && value.length > 0) {
            const placed = transaction.effects.find((effect) => effect.is(remove));
            const index = placed === undefined ? -1 : value.findIndex(({ key }) => key === placed.value);
            // What is written at the place goes behind it, as the caret stands behind it. The
            // image of one file goes in front of those that came after it.
            next = value.map((item, own) => ({
                ...item,
                at: transaction.changes.mapPos(item.at, index !== -1 && own > index ? 1 : -1),
            }));
        }
        for (const effect of transaction.effects) {
            if (effect.is(add)) {
                next = [...next, ...effect.value];
            } else if (effect.is(setPhase)) {
                const { key, phase, at } = effect.value;
                next = next.map((item) =>
                    item.key === key ? { ...item, phase, at: at ?? item.at, file: isFailed(phase) ? null : item.file } : item,
                );
            } else if (effect.is(remove)) {
                next = next.filter(({ key }) => key !== effect.value);
            }
        }
        return next;
    },
    provide: (field) =>
        EditorView.decorations.from(field, (items) => (view) => {
            const strings = view.state.facet(imageConfig)?.setup.strings;
            return strings === undefined || items.length === 0
                ? Decoration.none
                : Decoration.set(
                      items.map((item, index) =>
                          // In front of the caret, and in the order they came in.
                          Decoration.widget({ widget: new UploadWidget(item, strings), side: index - items.length }).range(item.at),
                      ),
                      true,
                  );
        }),
});

/** Ends what stands there: cancels an upload, or takes the sentence about a failure away. */
function end(view: EditorView, key: number): void {
    const item = view.state.field(pendingImages, false)?.find((candidate) => candidate.key === key);
    const strings = view.state.facet(imageConfig)?.setup.strings;
    if (item === undefined || strings === undefined) {
        return;
    }
    view.dispatch({
        effects: [remove.of(key), ...(isFailed(item.phase) ? [] : [EditorView.announce.of(strings.cancelled(item.name))])],
    });
    view.focus();
}

/** Stores what waits, one after the other, and puts the images into the text. */
class Uploads implements PluginValue {
    /** The file that is dealt with, and how to give it up. */
    private current: { readonly key: number; readonly giveUp: () => void } | null = null;
    private isRunning = false;
    private isGone = false;

    constructor(private readonly view: EditorView) {
        void this.sayWhatWasLeft();
        this.start();
    }

    update({ state }: ViewUpdate): void {
        const { current } = this;
        if (current !== null && !state.field(pendingImages).some(({ key }) => key === current.key)) {
            this.current = null;
            current.giveUp();
        }
        this.start();
    }

    /** The editor is taken away, or is given another text. It has the state of this one until then. */
    destroy(): void {
        const { state } = this.view;
        const lane = state.facet(imageConfig)?.lane;
        this.isGone = true;
        this.current?.giveUp();
        if (lane !== undefined) {
            const unfinished = (state.field(pendingImages, false) ?? []).filter(({ phase }) => !isFailed(phase));
            lane.left = [...lane.left, ...unfinished.map(({ name }) => name)];
        }
    }

    private start(): void {
        if (!this.isRunning && this.next() !== undefined) {
            this.isRunning = true;
            void this.run();
        }
    }

    private next(): Pending | undefined {
        return this.view.state.field(pendingImages).find(({ phase }) => phase === "waiting");
    }

    /** What a file has come to by now. Nothing once it was cancelled, or the text is another. */
    private find(key: number): Pending | undefined {
        return this.isGone ? undefined : this.view.state.field(pendingImages, false)?.find((item) => item.key === key);
    }

    private async run(): Promise<void> {
        // Nothing is changed while the view is still busy with the update that brought the files.
        await Promise.resolve();
        for (let item = this.isGone ? undefined : this.next(); item !== undefined; item = this.isGone ? undefined : this.next()) {
            try {
                await this.store(item);
            } catch {
                this.current = null;
                this.fail(item, "failed");
            }
        }
        this.isRunning = false;
    }

    private async store(item: Pending): Promise<void> {
        const service = this.view.state.facet(imageConfig)?.setup.service;
        const { file, key, name } = item;
        if (service === undefined || file === null) {
            this.fail(item, "failed");
            return;
        }
        const availability = await this.availability(service, key);
        const waiting = this.find(key);
        if (waiting === undefined) {
            return;
        }
        if (availability === "no-table" || availability === "no-rights") {
            this.fail(item, availability);
            return;
        }
        // The file before this one, or somebody who went on writing, can have taken the last room there was.
        const tried = writingImage(this.view.state, waiting.at, name, ANY_IMAGE);
        if (typeof tried === "string") {
            this.fail(item, tried);
            return;
        }
        this.view.dispatch({ effects: setPhase.of({ key, phase: "uploading" }) });
        const upload = service.store(file, name);
        this.current = {
            key,
            giveUp: () => {
                upload.cancel();
            },
        };
        const result = await upload.done;
        this.current = null;
        // A change next to a word that is being composed would take the word apart.
        for (let waits = 0; waits < COMPOSING_WAITS && this.find(key) !== undefined && this.view.composing; waits++) {
            await new Promise((resolve) => setTimeout(resolve, COMPOSING_WAIT_MS));
        }
        if (result.kind === "stored") {
            try {
                this.place(item, result.imageId, service);
            } catch (error) {
                if (!this.view.state.doc.toString().includes(result.imageId)) {
                    service.discard(result.imageId);
                }
                throw error;
            }
        } else if (result.kind === "failed") {
            this.fail(item, result.reason);
        }
    }

    /** Whether images can be kept here, as far as that is known. No longer waited for once the file is given up. */
    private async availability(service: ImageService, key: number): Promise<ImageAvailability> {
        const answer = await new Promise<ImageAvailability>((resolve) => {
            this.current = {
                key,
                giveUp: () => {
                    resolve("unknown");
                },
            };
            service
                .availability()
                .then(resolve)
                .catch(() => {
                    resolve("unknown");
                });
        });
        this.current = null;
        return answer;
    }

    /** Puts the image where its file waited. Where that cannot be done, no text will ever refer to its row. */
    private place({ key }: Pending, imageId: string, service: ImageService): void {
        const { view } = this;
        const strings = view.state.facet(imageConfig)?.setup.strings;
        const item = this.find(key);
        if (item === undefined || strings === undefined) {
            service.discard(imageId);
            return;
        }
        const written = writingImage(view.state, item.at, item.name, imageId, {
            effects: [remove.of(key), EditorView.announce.of(strings.inserted(item.name))],
        });
        if (typeof written === "string") {
            service.discard(imageId);
            this.fail(item, written);
            return;
        }
        // The button that goes away may be where the keyboard is.
        const { activeElement } = view.root;
        const isAtButton = activeElement?.closest(".cm-ay-upload")?.getAttribute("data-key") === key.toString();
        view.dispatch(written);
        if (isAtButton) {
            view.focus();
        }
    }

    private fail({ key, name }: Pending, reason: ImageFailure): void {
        const strings = this.view.state.facet(imageConfig)?.setup.strings;
        const now = this.find(key);
        if (now !== undefined && strings !== undefined) {
            this.view.dispatch({
                effects: [
                    setPhase.of({ key, phase: { failed: reason }, at: placeOfFailure(this.view.state, now.at, reason) }),
                    EditorView.announce.of(strings.failed(name, reason)),
                ],
            });
        }
    }

    /** An upload that ended with the text before says so in this one. */
    private async sayWhatWasLeft(): Promise<void> {
        await Promise.resolve();
        const { state } = this.view;
        const lane = state.facet(imageConfig)?.lane;
        if (!this.isGone && lane !== undefined && lane.left.length > 0) {
            const { left } = lane;
            lane.left = [];
            show(this.view, left.map((name) => pendingOf(name, null, state.doc.length, { failed: "interrupted" })));
        }
    }
}

/** Puts files beside the text, and says about them what is known at once. */
function show(view: EditorView, items: readonly Pending[]): void {
    const strings = view.state.facet(imageConfig)?.setup.strings;
    const [first] = items;
    if (strings === undefined || first === undefined) {
        return;
    }
    view.dispatch({
        effects: [
            add.of(items),
            EditorView.announce.of(items.map((item) => spoken(item, strings)).join(" ")),
            EditorView.scrollIntoView(first.at),
        ],
    });
}

/** Whether somebody has been in this text. Before that, its caret is at the start because it has to be somewhere. */
const visited = StateField.define<boolean>({
    create: (state) => state.field(focused),
    update: (value, { state }) => value || state.field(focused),
});

/** Where an image goes when nobody said where: behind what is selected, or to the end of a text nobody has been in. */
function placeOfCaret({ doc, selection }: EditorState, isVisited: boolean): number {
    return isVisited || !selection.main.empty || selection.main.head > 0 ? selection.main.to : doc.length;
}

/**
 * Takes files into the text: stores each of them, and writes its image at the
 * place once that is done. Nothing that stands in the text is replaced, what is
 * selected included, because the file may not make it. Returns whether the
 * files were taken; a field that takes none leaves them alone.
 */
export function insertImages(view: EditorView, files: readonly File[], at: number | null = null): boolean {
    const { state } = view;
    const setup = state.facet(imageConfig)?.setup;
    if (setup === undefined || files.length === 0 || !canAddImages(state)) {
        return false;
    }
    const place = at ?? placeOfCaret(state, state.field(visited));
    const items =
        files.length > MAX_FILES_AT_ONCE
            ? [pendingOf("", null, place, { failed: "too-many" })]
            : files.map((file) => {
                  const name = imageName(file.name, setup.strings.pastedName);
                  // Whoever cannot have an image here learns that before the file is sent.
                  const tried = writingImage(state, place, name, ANY_IMAGE);
                  if (typeof tried === "string") {
                      return pendingOf(name, null, placeOfFailure(state, place, tried), { failed: tried });
                  }
                  // Behind the signs of a heading or of a list, should it stand in front of them.
                  let writtenAt = place;
                  tried.changes.iterChangedRanges((from) => {
                      writtenAt = from;
                  });
                  return pendingOf(name, file, writtenAt, "waiting");
              });
    show(view, items);
    return true;
}

/**
 * Says that files are not taken in, for somebody who chose them while it was
 * still possible: a window for files stays open whatever becomes of the field.
 */
export function refuseImages(view: EditorView, files: readonly File[]): void {
    const { state } = view;
    const strings = state.facet(imageConfig)?.setup.strings;
    if (strings === undefined) {
        return;
    }
    const failed: ImageFailure = isLocked(state) ? "locked" : "failed";
    const place = placeOfCaret(state, state.field(visited));
    show(
        view,
        files.length > MAX_FILES_AT_ONCE
            ? [pendingOf("", null, place, { failed: "too-many" })]
            : files.map((file) => pendingOf(imageName(file.name, strings.pastedName), null, place, { failed })),
    );
}

export const uploads: Extension = [visited, pendingImages, ViewPlugin.fromClass(Uploads)];
