import clsx from 'clsx';
import Image from 'next/image';

/**
 * major.minor from NEXT_PUBLIC_APP_VERSION, falling back to package.json.
 *
 * The leading `v` is stripped before splitting: the container build feeds this
 * from the git tag, which is written `v3.3.0`, and without the strip `major`
 * came out as "v3" and the label read "vv3.3".
 */
export const appVersionLabel = (() => {
  const raw = (process.env.NEXT_PUBLIC_APP_VERSION || '3.0.2').replace(
    /^v/,
    ''
  );
  const [major, minor] = raw.split('.');
  return `v${major}.${minor ?? '0'}`;
})();

export const BrandMark = ({ className }: { className?: string }) => (
  <Image
    src="/branding/mali-icon.svg"
    alt=""
    width={48}
    height={48}
    unoptimized
    className={className}
  />
);

export const PostQueenLogo = ({
  wordmark = false,
  tileClassName = 'size-9',
  wordClassName = 'text-[22px]',
  className,
}: {
  wordmark?: boolean;
  tileClassName?: string;
  wordClassName?: string;
  className?: string;
}) => (
  <span className={clsx('inline-flex min-w-0 items-center', className)}>
    {wordmark ? (
      <Image
        src="/branding/mali-logo.webp"
        alt="Mali Posts"
        width={320}
        height={112}
        unoptimized
        className={clsx('h-auto w-[108px] max-w-full object-contain', wordClassName)}
      />
    ) : (
      <span className={clsx('grid shrink-0 place-items-center', tileClassName)}>
        <BrandMark className="size-full" />
      </span>
    )}
  </span>
);
