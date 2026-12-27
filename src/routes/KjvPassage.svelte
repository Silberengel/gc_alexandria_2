<script lang="ts">
  import { onMount } from 'svelte';
  import { replace } from 'svelte-spa-router';
  import { kjvPassagePublicationPath, parseKjvPassage } from '$lib/kjv-passage';
  import LoadingHint from '$lib/components/LoadingHint.svelte';

  /** `/kjv/john/3?verse=16` → King James publication reader. */
  let { params = {} }: { params?: { book?: string; chapter?: string } } = $props();

  onMount(() => {
    const pathname = `/kjv/${params.book ?? ''}/${params.chapter ?? ''}`;
    const search = window.location.hash.includes('?')
      ? window.location.hash.slice(window.location.hash.indexOf('?'))
      : window.location.search;
    const focus = parseKjvPassage(pathname, search);
    if (!focus) {
      replace('/');
      return;
    }
    replace(kjvPassagePublicationPath(focus));
  });
</script>

<LoadingHint message="Opening passage…" />
