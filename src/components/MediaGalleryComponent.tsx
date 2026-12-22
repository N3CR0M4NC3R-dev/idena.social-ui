import { useState } from 'react';
import type { MouseEventLocal } from '../App.exports';
import { ERROR_LOADING_MEDIA_FILE_NAME, getMediaKind } from '../logic/media';
import MediaComponent from './MediaComponent';
import { CloseIcon, GripIcon } from './icons';

type MediaGalleryComponentProps = {
    files: File[],
    // Each file's IPFS CID, where it has one: a long video posted without network storage can then be stored on the
    // network, and, for a viewer logged in with their own node who isn't the poster (canKeepCopy), kept on that node.
    cids?: string[],
    canKeepCopy?: boolean,
    // A lone picture or video keeps its own shape, sized by these classes.
    singleClassName: string,
    // Several pictures and videos share a 16:9 grid, sized by these classes.
    gridClassName: string,
    onExpandImage?: (e: MouseEventLocal, index: number) => void,
    onRemove?: (e: MouseEventLocal, index: number) => void,
    // Moves the media at from to to, the others shifting. Only within the pictures and videos, or within the sounds.
    onReorder?: (from: number, to: number) => void,
};

// The span of each cell, by how many pictures and videos share the grid.
const gridLayouts: Record<number, { grid: string, cells: string[] }> = {
    2: { grid: 'grid-cols-2', cells: ['', ''] },
    3: { grid: 'grid-cols-2 grid-rows-2', cells: ['row-span-2', '', ''] },
    4: { grid: 'grid-cols-2 grid-rows-2', cells: ['', '', '', ''] },
    5: { grid: 'grid-cols-6 grid-rows-2', cells: ['col-span-3', 'col-span-3', 'col-span-2', 'col-span-2', 'col-span-2'] },
};

const overlayButtonClassName = 'inline-flex size-8 flex-none cursor-pointer items-center justify-center rounded-full bg-black/75 text-white backdrop-blur-sm hover:bg-black/60';

// A drag starts once the pointer has moved this far (px), so a click stays a click.
const DRAG_THRESHOLD = 4;

const isSound = (file: File) => getMediaKind(file.type) === 'audio';

// A post's media: pictures and videos first, in a grid when there are several, then its sounds, one under another.
// The indexes given to onExpandImage, onRemove and onReorder are positions in files.
function MediaGalleryComponent(props: MediaGalleryComponentProps) {

    const {
        files,
        cids,
        canKeepCopy,
        singleClassName,
        gridClassName,
        onExpandImage,
        onRemove,
        onReorder,
    } = props;

    const [drag, setDrag] = useState<{ from: number, over?: number }>();

    const indexedFiles = files.map((file, index) => ({ file, index }));
    const visualFiles = indexedFiles.filter(({ file }) => !isSound(file));
    const soundFiles = indexedFiles.filter(({ file }) => isSound(file));
    const gridLayout = gridLayouts[visualFiles.length];

    // While dragging, a group as it would be once dropped: the dragged media moved to where it's over.
    const previewed = (group: typeof indexedFiles) => {
        const fromPosition = group.findIndex(({ index }) => index === drag?.from);
        const overPosition = group.findIndex(({ index }) => index === drag?.over);

        if (fromPosition === -1 || overPosition === -1) {
            return group;
        }

        const moved = [...group];
        moved.splice(overPosition, 0, ...moved.splice(fromPosition, 1));

        return moved;
    };

    const canReorder = (index: number, to: number) =>
        !!onReorder && to !== index && to >= 0 && to < files.length && isSound(files[to]) === isSound(files[index]);

    const expandHandler = (index: number) => onExpandImage && ((e: MouseEventLocal) => onExpandImage(e, index));

    // A mouse drags a picture by the picture or by its grip; a touch, a video or a sound by the grip only, so that
    // a touch still scrolls the page and the players' controls still work.
    const dragStartHandler = (e: React.PointerEvent<HTMLElement>, index: number, fromGrip: boolean) => {
        if (!onReorder || e.button !== 0) {
            return;
        }

        if (!fromGrip && (e.pointerType === 'touch' || (e.target as HTMLElement).closest('button, video, audio'))) {
            return;
        }

        // no text selection or native picture drag while dragging
        e.preventDefault();

        const gallery = e.currentTarget.closest('[data-media-gallery]');
        const { clientX: startX, clientY: startY } = e;
        let dragging = false;
        let over: number | undefined;

        const moveHandler = (moveEvent: PointerEvent) => {
            if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD) {
                return;
            }

            dragging = true;

            // Places, not media, are what's under the pointer: the preview moves the media between places that stay
            // put, so the place under the pointer doesn't change when the preview does. Between places, in the
            // gallery's gaps, the preview stays as it is; outside the gallery, it goes back to the actual order.
            const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
            const target = hit?.closest<HTMLElement>('[data-media-index]');

            if (!hit || !gallery?.contains(hit)) {
                over = undefined;
            } else if (target) {
                const targetIndex = Number(target.dataset.mediaIndex);
                over = canReorder(index, targetIndex) ? targetIndex : undefined;
            }

            setDrag({ from: index, over });
        };

        const endHandler = (endEvent: PointerEvent) => {
            window.removeEventListener('pointermove', moveHandler);
            window.removeEventListener('pointerup', endHandler);
            window.removeEventListener('pointercancel', endHandler);

            setDrag(undefined);

            if (dragging && endEvent.type === 'pointerup' && over !== undefined) {
                onReorder(index, over);
            }
        };

        window.addEventListener('pointermove', moveHandler);
        window.addEventListener('pointerup', endHandler);
        window.addEventListener('pointercancel', endHandler);
    };

    const gripKeyDownHandler = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];

        if (!step) {
            return;
        }

        e.preventDefault();

        if (!canReorder(index, index + step)) {
            return;
        }

        onReorder!(index, index + step);

        // The moved media's grip keeps the focus. Items are keyed by position, so the grip at its new position is
        // already there; focusing it now, not after the render, keeps a quick second press from moving it back.
        e.currentTarget.closest('[data-media-gallery]')?.querySelector<HTMLElement>(`[data-media-index="${index + step}"] [data-media-grip]`)?.focus();
    };

    // Each item's own: the props of its element, and its grip and remove button. index is the media's position in
    // files; place is the position in files of the media shown there when not dragging, which a drop there moves to.
    const itemControls = (index: number, place: number, groupSize: number) => {
        const reorderable = !!onReorder && groupSize > 1;

        return {
            itemProps: {
                'data-media-index': place,
                ...(reorderable && { onPointerDown: (e: React.PointerEvent<HTMLElement>) => dragStartHandler(e, index, false) }),
                className: drag?.from === index ? 'opacity-40' : '',
            },
            grip: reorderable && <button
                type="button"
                data-media-grip
                aria-label="Move media (drag, or use the arrow keys)"
                title="Drag to reorder"
                className={`${overlayButtonClassName} touch-none cursor-grab`}
                onPointerDown={(e) => dragStartHandler(e, index, true)}
                onKeyDown={(e) => gripKeyDownHandler(e, index)}
            >
                <GripIcon className="size-[18px]" />
            </button>,
            remove: onRemove && <button type="button" aria-label="Remove media" title="Remove media" className={overlayButtonClassName} onClick={(e) => onRemove(e, index)}>
                <CloseIcon className="size-[18px]" />
            </button>,
        };
    };

    if (!files.length) {
        return null;
    }

    const single = visualFiles.length === 1 && itemControls(visualFiles[0].index, visualFiles[0].index, 1);

    // While dragging, the players ignore the pointer: Chrome sends no pointerup for a release over a player.
    return (
        <div data-media-gallery className={`flex min-w-0 flex-col gap-2 ${drag ? '[&_audio]:pointer-events-none [&_video]:pointer-events-none' : ''}`} onDragStart={onReorder && ((e) => e.preventDefault())}>
            {single && <div {...single.itemProps} className={`relative w-fit max-w-full ${single.itemProps.className}`}>
                <MediaComponent className={singleClassName} file={visualFiles[0].file} cid={cids?.[visualFiles[0].index]} canKeepCopy={canKeepCopy} onExpandImage={expandHandler(visualFiles[0].index)} />
                <div className="absolute top-1 left-1">{single.remove}</div>
            </div>}
            {gridLayout && <div className={`grid aspect-video gap-0.5 overflow-hidden rounded-2xl border border-line ${gridLayout.grid} ${gridClassName}`}>
                {previewed(visualFiles).map(({ file, index }, cellIndex) => {
                    const place = visualFiles[cellIndex].index;
                    const { itemProps, grip, remove } = itemControls(index, place, visualFiles.length);

                    return <div key={place} {...itemProps} className={`relative min-h-0 min-w-0 ${gridLayout.cells[cellIndex]} ${itemProps.className}`}>
                        <MediaComponent className={`block size-full ${file.name === ERROR_LOADING_MEDIA_FILE_NAME ? 'bg-surface object-contain' : 'object-cover'}`} file={file} cid={cids?.[index]} canKeepCopy={canKeepCopy} onExpandImage={expandHandler(index)} />
                        {remove && <div className="absolute top-1 left-1">{remove}</div>}
                        {grip && <div className="absolute top-1 right-1">{grip}</div>}
                    </div>;
                })}
            </div>}
            {previewed(soundFiles).map(({ file, index }, rowIndex) => {
                const place = soundFiles[rowIndex].index;
                const { itemProps, grip, remove } = itemControls(index, place, soundFiles.length);

                return <div key={place} {...itemProps} className={`relative flex min-w-0 items-center gap-2 rounded-full ${itemProps.className}`}>
                    {grip}
                    <MediaComponent className="" file={file} />
                    {remove}
                </div>;
            })}
        </div>
    );
}

export default MediaGalleryComponent;
