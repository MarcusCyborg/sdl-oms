'use client';

import { Download, Eye, EyeOff, Printer } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHead } from '@/components/ui';

export function PrintableDocumentShell({
  title,
  description,
  tag,
  back,
  excelHref,
  excelLabel = 'Xuất Excel (.xlsx)',
  voucher,
  defaultPreview = false,
  autoPrint = false,
  children,
}: {
  title: string;
  description: string;
  tag?: ReactNode;
  back?: { href: string; label: string };
  excelHref?: string;
  excelLabel?: string;
  voucher: ReactNode;
  defaultPreview?: boolean;
  autoPrint?: boolean;
  children: ReactNode;
}) {
  const [showPreview, setShowPreview] = useState(defaultPreview || autoPrint);
  const autoPrintedRef = useRef(false);

  useEffect(() => {
    setShowPreview(defaultPreview || autoPrint);
  }, [defaultPreview, autoPrint]);

  useEffect(() => {
    if (autoPrint && !autoPrintedRef.current) {
      autoPrintedRef.current = true;
      const timer = setTimeout(() => {
        window.print();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [autoPrint]);

  return (
    <>
      <PageHead
        title={title}
        description={description}
        tag={tag}
        back={back}
        action={
          <div className="doc-export-actions no-print">
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={showPreview}
              onClick={() => setShowPreview(prev => !prev)}
            >
              {showPreview ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              {showPreview ? 'Ẩn mẫu bản in' : 'Xem mẫu bản in'}
            </button>
            {excelHref && (
              <a href={excelHref} download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                {excelLabel}
              </a>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.print()}
            >
              <Printer size={16} aria-hidden="true" />
              In / Lưu PDF
            </button>
          </div>
        }
      />

      <div className="doc-shell-stack">
        <div className="screen-only-doc">
          {children}
        </div>

        <div className={showPreview ? 'print-voucher-wrap is-preview' : 'print-voucher-wrap'} aria-label="Mẫu chứng từ in A4">
          {voucher}
        </div>
      </div>
    </>
  );
}
