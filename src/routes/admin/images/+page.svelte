<script lang="ts">
    import { pageTitle } from '#lib/components/layout/navigation.js';
    import { invalidate } from '$app/navigation';
    import { thumbnailUrl } from '#lib/shared/images.js';
    import { ADMIN_IMAGES } from '#lib/shared/dependencies.js';
    import {
        Archive,
        Download,
        FileArchive,
        Image,
        LoaderCircle,
        MapPinOff,
        RefreshCw,
        Square,
        SquareCheckBig,
        SquarePen,
        Trash,
        Upload
    } from '@lucide/svelte';
    import { m } from '#lib/paraglide/messages.js';
    import { Badge } from '#lib/components/ui/badge/index.js';
    import { Button } from '#lib/components/ui/button/index.js';
    import SearchField from '#lib/components/admin/SearchField.svelte';
    import ImageCleanDialog from '#lib/components/admin/dialogs/ImageCleanDialog.svelte';
    import ImageDeleteDialog from '#lib/components/admin/dialogs/ImageDeleteDialog.svelte';
    import { producerLabel, wishLabel } from '#lib/components/admin/wine-labels.js';
    import ImageRenameDialog from '#lib/components/admin/dialogs/ImageRenameDialog.svelte';
    import ZipImportInfoDialog from '#lib/components/admin/dialogs/ZipImportInfoDialog.svelte';
    import ZipImportResultsDialog from '#lib/components/admin/dialogs/ZipImportResultsDialog.svelte';
    import { ImageSelection } from '#lib/components/admin/image-selection.svelte.js';
    import { Jobs } from '#lib/components/admin/jobs.svelte.js';
    import { downloadBlob, errorMessage, request } from '#lib/api/client.js';
    import { toasts } from '#lib/stores/toast.svelte.js';
    import { formatDateTime, formatFileSize, today } from '#lib/utils/format.js';
    import type { AdminImageDTO, CleanedImagesDTO, ZipImportDTO } from '#lib/shared/dto.js';
    import { cleanImages } from './clean';
    import { uploadImageBatches } from './upload';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();

    const selection = new ImageSelection(() => data.images);
    const jobs = new Jobs<'upload' | 'export-selected' | 'export' | 'zip' | 'clean' | 'refresh'>();

    let uploadProgress = $state({ saved: 0, failed: 0, total: 0 });
    let cleanProgress = $state({ processed: 0, total: 0, cleaned: 0 });
    let showClean = $state(false);
    let uploadInput = $state<HTMLInputElement>();
    let zipInput = $state<HTMLInputElement>();
    let showZipInfo = $state(false);
    let zipResults = $state<ZipImportDTO | null>(null);
    let showZipResults = $state(false);
    let renaming = $state<AdminImageDTO | null>(null);
    let showRename = $state(false);
    let toDelete = $state<string[]>([]);
    let showDelete = $state(false);

    /** Makes the browser save the images as one zip: the selected ones, or those in view. */
    const exportImages = (
        job: 'export-selected' | 'export',
        imageIds: string[],
        fallbackName: string
    ) =>
        jobs.run(job, async () => {
            try {
                const filename = await downloadBlob('/api/admin/download-images', fallbackName, {
                    method: 'POST',
                    json: { imageIds }
                });
                toasts.add(
                    m['toast.exported_images']({ count: imageIds.length, filename }),
                    'success'
                );
            } catch (error) {
                toasts.add(m['toast.failed_to_export_images']({ error: errorMessage(error) }));
            }
        });

    const exportSelected = () =>
        exportImages('export-selected', selection.ids, `wine-images-${today()}.zip`);
    // The images in view, which the search may narrow.
    const exportVisible = () =>
        exportImages(
            'export',
            selection.visible.map((image) => image.id),
            `all-wine-images-${today()}.zip`
        );

    function upload(input: HTMLInputElement) {
        const files = Array.from(input.files ?? []);
        input.value = '';
        const images = files.filter((file) => file.type.startsWith('image/'));
        if (images.length < files.length) {
            toasts.add(
                m['toast.invalid_files_skipped']({ count: files.length - images.length }),
                'warning'
            );
        }
        if (images.length === 0) return;

        return jobs.run('upload', async () => {
            try {
                await uploadImageBatches(images, (counts) => {
                    uploadProgress = { ...counts, total: images.length };
                });
                if (uploadProgress.saved > 0) {
                    toasts.add(
                        m['toast.uploaded_images_success']({ count: uploadProgress.saved }),
                        'success'
                    );
                }
            } catch (error) {
                toasts.add(
                    m['toast.upload_failed']({
                        error: errorMessage(error),
                        saved: uploadProgress.saved,
                        total: images.length
                    }),
                    'warning',
                    0
                );
            }
            if (uploadProgress.failed > 0) {
                toasts.add(
                    m['toast.failed_to_upload_images']({ count: uploadProgress.failed }),
                    'warning'
                );
            }
            // Even a lost response may have saved images.
            await invalidate(ADMIN_IMAGES).catch(() =>
                toasts.add(m['toast.failed_to_load_existing_images']())
            );
        });
    }

    function importZip(input: HTMLInputElement) {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.zip')) {
            toasts.add(m['toast.please_select_zip']());
            return;
        }

        return jobs.run('zip', async () => {
            try {
                zipResults = await request<ZipImportDTO>('/api/admin/import-images-zip', {
                    method: 'POST',
                    body: file.slice(0, file.size, 'application/zip')
                });
                showZipResults = true;
                await invalidate(ADMIN_IMAGES);
            } catch (error) {
                toasts.add(m['toast.image_import_failed']({ error: errorMessage(error) }));
            }
        });
    }

    const NOT_CLEANED: Record<CleanedImagesDTO['left'][number]['reason'], () => string> = {
        too_large: m['admin.not_cleaned_too_large'],
        unsupported: m['admin.not_cleaned_unsupported'],
        damaged: m['admin.not_cleaned_damaged'],
        changing: m['admin.not_cleaned_changing'],
        error: m['admin.not_cleaned_error']
    };

    const clean = () =>
        jobs.run('clean', async () => {
            cleanProgress = { processed: 0, total: data.images.length, cleaned: 0 };
            try {
                const left = await cleanImages((progress) => (cleanProgress = progress));
                if (cleanProgress.cleaned > 0 || left.length === 0) {
                    toasts.add(
                        m['toast.images_cleaned']({ count: cleanProgress.cleaned }),
                        'success'
                    );
                }
                for (const [reason, images] of Map.groupBy(left, ({ reason }) => reason)) {
                    const names = images.slice(0, 3).map(({ filename }) => filename);
                    if (images.length > names.length) names.push('…');
                    toasts.add(
                        m['toast.images_not_cleaned']({
                            count: images.length,
                            reason: NOT_CLEANED[reason](),
                            names: names.join(', ')
                        }),
                        'warning',
                        0
                    );
                }
            } catch (error) {
                toasts.add(m['toast.image_cleaning_stopped']({ error: errorMessage(error) }));
            }
            // Their sizes changed, even when the cleaning stopped on the way
            await invalidate(ADMIN_IMAGES).catch(() =>
                toasts.add(m['toast.failed_to_load_existing_images']())
            );
        });

    function startRename(image: AdminImageDTO) {
        renaming = image;
        showRename = true;
    }

    function startDelete(imageIds: string[]) {
        toDelete = imageIds;
        showDelete = true;
    }
</script>

<svelte:head>
    <title>{pageTitle(m['admin.images'](), m['admin.title']())}</title>
</svelte:head>

<section class="space-y-4 rounded-lg border p-4">
    <h2 class="text-lg font-semibold">{m['admin.wine_images']()}</h2>

    <SearchField
        value={selection.query}
        placeholder={m['admin.search_images']()}
        onSearch={(query) => selection.search(query)}
    />

    <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
            <Button
                size="sm"
                variant="outline"
                onclick={() => selection.toggleAll()}
                disabled={selection.visible.length === 0}
            >
                {#if selection.allSelected}
                    <Square class="h-4 w-4 mr-1" />
                    {m['admin.select_none']()}
                {:else}
                    <SquareCheckBig class="h-4 w-4 mr-1" />
                    {m['common.select_all']()}
                {/if}
            </Button>
            {#if selection.ids.length > 0}
                <Badge variant="secondary">
                    {m['common.selected_count']({ count: selection.ids.length })}
                </Badge>
                <Button size="sm" onclick={exportSelected} disabled={jobs.running !== null}>
                    {#if jobs.running === 'export-selected'}
                        <LoaderCircle class="h-4 w-4 mr-1 animate-spin" />
                    {:else}
                        <Download class="h-4 w-4 mr-1" />
                    {/if}
                    {m['admin.export_selected']()}
                </Button>
                <Button size="sm" variant="destructive" onclick={() => startDelete(selection.ids)}>
                    <Trash class="h-4 w-4 mr-1" />
                    {m['admin.delete_selected']()}
                </Button>
            {/if}
        </div>
        <div class="flex flex-wrap items-center gap-2">
            <Button
                size="sm"
                variant="outline"
                onclick={() => uploadInput?.click()}
                disabled={jobs.running !== null}
            >
                {#if jobs.running === 'upload'}
                    <LoaderCircle class="h-4 w-4 mr-1 animate-spin" />
                {:else}
                    <Upload class="h-4 w-4 mr-1" />
                {/if}
                {m['admin.upload_images']()}
            </Button>
            <input
                type="file"
                accept="image/*"
                multiple
                class="hidden"
                bind:this={uploadInput}
                onchange={(event) => upload(event.currentTarget)}
            />
            <Button
                size="sm"
                variant="outline"
                onclick={exportVisible}
                disabled={jobs.running !== null || selection.visible.length === 0}
            >
                {#if jobs.running === 'export'}
                    <LoaderCircle class="h-4 w-4 mr-1 animate-spin" />
                {:else}
                    <Archive class="h-4 w-4 mr-1" />
                {/if}
                {m['admin.export_zip']()}
            </Button>
            <Button
                size="sm"
                variant="outline"
                onclick={() => (showZipInfo = true)}
                disabled={jobs.running !== null}
            >
                {#if jobs.running === 'zip'}
                    <LoaderCircle class="h-4 w-4 mr-1 animate-spin" />
                {:else}
                    <FileArchive class="h-4 w-4 mr-1" />
                {/if}
                {m['admin.import_images_from_zip']()}
            </Button>
            <input
                type="file"
                accept=".zip"
                class="hidden"
                bind:this={zipInput}
                onchange={(event) => importZip(event.currentTarget)}
            />
            <Button
                size="sm"
                variant="outline"
                onclick={() => (showClean = true)}
                disabled={jobs.running !== null || data.images.length === 0}
            >
                {#if jobs.running === 'clean'}
                    <LoaderCircle class="h-4 w-4 mr-1 animate-spin" />
                {:else}
                    <MapPinOff class="h-4 w-4 mr-1" />
                {/if}
                {m['admin.clean_images']()}
            </Button>
            <Button
                size="sm"
                variant="outline"
                onclick={() => jobs.run('refresh', () => invalidate(ADMIN_IMAGES))}
                disabled={jobs.running !== null}
            >
                <RefreshCw
                    class="h-4 w-4 mr-1 {jobs.running === 'refresh' ? 'animate-spin' : ''}"
                />
                {m['admin.refresh']()}
            </Button>
        </div>
    </div>

    {#if jobs.running === 'upload'}
        <p role="status" class="text-sm text-muted-foreground">
            {m['admin.image_upload_progress']({
                processed: uploadProgress.saved + uploadProgress.failed,
                total: uploadProgress.total
            })}
        </p>
    {:else if jobs.running === 'clean'}
        <p role="status" class="text-sm text-muted-foreground">
            {m['admin.image_upload_progress']({
                processed: cleanProgress.processed,
                total: cleanProgress.total
            })}
        </p>
    {/if}

    {#if selection.visible.length === 0}
        <div class="py-8 text-center">
            <Image class="h-16 w-16 mx-auto text-muted-foreground mb-4" />
            <p class="text-lg font-medium mb-2">{m['admin.no_wine_images_found']()}</p>
            <p class="text-muted-foreground">
                {selection.query
                    ? m['admin.no_images_match_search']()
                    : m['admin.upload_images_instruction']()}
            </p>
        </div>
    {:else}
        <ul class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {#each selection.visible as image (image.id)}
                {@const wineNames = [
                    ...image.wines.map((wine) => wine.name),
                    ...image.producers.map(producerLabel),
                    ...image.wishes.map(wishLabel)
                ].join(', ')}
                <li
                    class="border rounded-lg overflow-hidden bg-card hover:shadow-md transition-shadow"
                >
                    <div class="aspect-square bg-muted relative">
                        <img
                            src={thumbnailUrl(image.url)}
                            alt={image.filename}
                            class="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                        />
                        <input
                            type="checkbox"
                            class="absolute top-2 left-2 w-4 h-4 rounded shadow"
                            aria-label={image.filename}
                            checked={selection.has(image.id)}
                            onchange={(event) =>
                                selection.toggle(image.id, event.currentTarget.checked)}
                        />
                    </div>
                    <div class="p-3">
                        <p class="text-sm font-medium truncate mb-1" title={image.filename}>
                            {image.filename}
                        </p>
                        <p class="text-xs truncate mb-1" title={wineNames}>
                            {wineNames || m['admin.image_unused']()}
                        </p>
                        <p class="text-xs text-muted-foreground mb-2">
                            {formatFileSize(image.size)} • {formatDateTime(image.lastModified)}
                        </p>
                        <div class="flex gap-1">
                            <Button
                                size="sm"
                                variant="outline"
                                class="flex-1 text-xs h-7"
                                onclick={() => startRename(image)}
                            >
                                <SquarePen class="h-3 w-3 mr-1" />
                                {m['admin.rename']()}
                            </Button>
                            <Button
                                size="sm"
                                variant="destructive"
                                class="h-7 w-7 p-0"
                                aria-label={m['admin.delete_image']()}
                                onclick={() => startDelete([image.id])}
                            >
                                <Trash class="h-3 w-3" />
                            </Button>
                        </div>
                    </div>
                </li>
            {/each}
        </ul>
    {/if}
</section>

<ImageCleanDialog bind:open={showClean} onConfirm={clean} />
<ImageRenameDialog bind:open={showRename} image={renaming} />
<ImageDeleteDialog bind:open={showDelete} imagesToDelete={toDelete} images={data.images} />
<ZipImportInfoDialog bind:open={showZipInfo} onProceedWithImport={() => zipInput?.click()} />
<ZipImportResultsDialog bind:open={showZipResults} bind:zipImportResults={zipResults} />
