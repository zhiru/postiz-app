'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';

export const useIntegrationList = () => {
  const fetch = useFetch();
  return useSWR('/flows/integrations', async (path) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Could not load Instagram channels');
    return (await response.json()).integrations;
  }, { shouldRetryOnError: false });
};
