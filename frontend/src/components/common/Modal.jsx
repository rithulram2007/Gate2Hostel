import { useEffect, useRef } from 'react';

export default function Modal({ labelledBy, onClose, children, width = 'max-w-lg' }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={labelledBy} aria-modal="true"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={'m-auto w-[calc(100%-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-auto overscroll-contain rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl backdrop:bg-slate-950/70 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 ' + width}>
      {children}
    </dialog>
  );
}
