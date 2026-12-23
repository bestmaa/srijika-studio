import icon from '../../src-tauri/icons/icon.svg?no-inline';

export function StudioMark({ size }: { size: number }) {
  return (
    <img className="studio-mark" src={icon} alt="" width={size} height={size} draggable={false} />
  );
}
