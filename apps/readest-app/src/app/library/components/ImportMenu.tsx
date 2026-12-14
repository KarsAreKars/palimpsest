import clsx from 'clsx';
import { MdExpandMore, MdLink, MdMenuBook, MdRssFeed } from 'react-icons/md';
import { LuLibrary } from 'react-icons/lu';
import { IoFileTray } from 'react-icons/io5';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import MenuItem from '@/components/MenuItem';
import Menu from '@/components/Menu';

export interface ImportMenuProps {
  menuClassName?: string;
  setIsDropdownOpen?: (open: boolean) => void;
  onImportBooksFromFiles: () => void;
  onImportBooksFromDirectory?: () => void;
  onImportBookFromUrl?: () => void;
  onImportBookFromNovelUrl?: () => void;
  onOpenCatalogManager: () => void;
  onOpenFeeds: () => void;
}

const ImportMenu: React.FC<ImportMenuProps> = ({
  menuClassName,
  setIsDropdownOpen,
  onImportBooksFromFiles,
  onImportBooksFromDirectory,
  onImportBookFromUrl,
  onImportBookFromNovelUrl,
  onOpenCatalogManager,
  onOpenFeeds,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();

  const handleImportFromFiles = () => {
    onImportBooksFromFiles();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromDirectory = () => {
    onImportBooksFromDirectory?.();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromUrl = () => {
    onImportBookFromUrl?.();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromNovelUrl = () => {
    onImportBookFromNovelUrl?.();
    setIsDropdownOpen?.(false);
  };

  const handleOpenCatalogManager = () => {
    onOpenCatalogManager();
    setIsDropdownOpen?.(false);
  };

  const handleOpenFeeds = () => {
    onOpenFeeds();
    setIsDropdownOpen?.(false);
  };

  return (
    <Menu
      className={clsx('dropdown-content !relative z-[1] mt-3 p-2', menuClassName)}
      onCancel={() => setIsDropdownOpen?.(false)}
    >
      <MenuItem
        label={_('From Local File')}
        Icon={<IoFileTray className='h-5 w-5' />}
        onClick={handleImportFromFiles}
      />
      <details className='group border-ink/15 mt-1 border-t pt-1'>
        <summary
          role='button'
          className='plate-meta hover:text-ink flex cursor-pointer list-none items-center gap-1 rounded-[2px] px-2 py-2'
        >
          {' '}
          <MdExpandMore
            aria-hidden='true'
            className='not-eink:transition-transform h-4 w-4 duration-150 group-open:rotate-180'
          />
          {_('More ways to import')}
        </summary>
        <div className='ps-2'>
          {onImportBooksFromDirectory && (
            <MenuItem
              label={_('From Directory')}
              Icon={<IoFileTray className='h-5 w-5' />}
              onClick={handleImportFromDirectory}
            />
          )}
          {onImportBookFromUrl && (
            <MenuItem
              label={_('From Web URL')}
              Icon={<MdLink className='h-5 w-5' />}
              onClick={handleImportFromUrl}
            />
          )}
          {onImportBookFromNovelUrl && (
            <MenuItem
              label={_('From Web Novel')}
              Icon={<MdMenuBook className='h-5 w-5' />}
              onClick={handleImportFromNovelUrl}
            />
          )}
          <MenuItem
            label={_('From Feed URL')}
            Icon={<MdRssFeed className='h-5 w-5' />}
            onClick={handleOpenFeeds}
          />
          <MenuItem
            label={
              appService?.isOnlineCatalogsAccessible ? _('Online Library') : _('OPDS Catalogs')
            }
            Icon={<LuLibrary className='h-5 w-5' />}
            onClick={handleOpenCatalogManager}
          />
        </div>
      </details>
    </Menu>
  );
};

export default ImportMenu;
