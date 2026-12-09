'use client';

import { createContext, useContext, type ReactNode } from 'react';

const DatasetEpochContext = createContext<number | null>(null);

export function DatasetEpochProvider({
  epoch,
  children,
}: {
  epoch: number | null;
  children: ReactNode;
}) {
  return (
    <DatasetEpochContext.Provider value={epoch}>
      {children}
    </DatasetEpochContext.Provider>
  );
}

export function useDatasetEpoch(): number | null {
  return useContext(DatasetEpochContext);
}

export function DatasetEpochInput() {
  const epoch = useDatasetEpoch();
  if (!epoch) return null;
  return <input type="hidden" name="datasetEpoch" value={String(epoch)} />;
}
