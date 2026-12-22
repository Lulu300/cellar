import { createHash } from 'node:crypto';
import {
    originHandlers,
    wineClassificationHandlers,
    wineColorHandlers,
    wineFormatHandlers,
    wineTypeHandlers
} from '#lib/server/features/catalog/service.js';
import { countryHandlers, regionHandlers } from '#lib/server/features/geography/service.js';
import { producerNames } from '#lib/server/features/producers/service.js';
import type { ReferencesDTO, VersionedReferencesDTO } from '#lib/shared/dto.js';

const pickOption = ({ id, name }: { id: string; name: string }) => ({ id, name });

/**
 * The reference lists shared by the pages, with a hash of their content: any write to them, by any
 * session or tool, an import or a restore included, gives another version.
 */
export function versionedReferences(): VersionedReferencesDTO {
    const lists: ReferencesDTO = {
        wineTypes: wineTypeHandlers.list().map(pickOption),
        wineColors: wineColorHandlers.list().map(pickOption),
        wineClassifications: wineClassificationHandlers.list().map(pickOption),
        wineFormats: wineFormatHandlers.list().map(pickOption),
        countries: countryHandlers.list().map(pickOption),
        regions: (regionHandlers.list() as ReferencesDTO['regions']).map(
            ({ id, name, countryId, countryName }) => ({ id, name, countryId, countryName })
        ),
        origins: originHandlers.list().map(pickOption),
        producers: producerNames()
    };
    const version = createHash('sha256').update(JSON.stringify(lists)).digest('base64url');
    return { version, lists };
}
