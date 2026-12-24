/** Shown at once, while the desktop's data is being fetched. */
export default function Loading() {
  return (
    <div className="desktop-root wallpaper-default-gradient flex items-center justify-center" role="status" aria-label="Loading the desktop">
      <span className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: 'rgba(137,180,250,0.25)', borderTopColor: '#89b4fa' }} />
    </div>
  );
}
