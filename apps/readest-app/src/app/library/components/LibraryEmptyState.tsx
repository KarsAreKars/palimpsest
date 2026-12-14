import * as React from 'react';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';

interface LibraryEmptyStateProps {
  onImport: (anchor: HTMLElement) => void;
}

const LibraryEmptyState: React.FC<LibraryEmptyStateProps> = ({ onImport }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const isMobile = appService?.isMobile ?? false;

  return (
    <div className='text-center'>
      <div className='flex max-w-md flex-col items-center'>
        <span className='ornament mb-6' aria-hidden='true'>
          ✳
        </span>
        <h1 className='plate-title mb-3 text-2xl'>{_('The shelf awaits its first volume')}</h1>
        <p className='plate-meta mb-12 text-pretty leading-relaxed'>
          {isMobile
            ? _('Choose a PDF from your device to read, listen, and ask questions.')
            : _(
                'Drop a PDF to read, listen, and ask questions, or choose a volume from your computer.',
              )}
        </p>
        <div className='flex w-full max-w-xs flex-col gap-3'>
          <button
            type='button'
            aria-haspopup='menu'
            className='stamp-btn h-11 min-h-11 rounded-[2px]'
            onClick={(event) => onImport(event.currentTarget)}
          >
            {_('Import Books')}
          </button>
          {/* TODO: add a 'Browse free catalogs' secondary action that opens the
              OPDS dialog (handleShowOPDSDialog) once we settle on placement. */}
        </div>
      </div>
    </div>
  );
};

export default LibraryEmptyState;
