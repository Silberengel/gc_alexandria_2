<script lang="ts">
  import { KIND } from '$lib/constants';
  import CatalogSearch from './CatalogSearch.svelte';
</script>

<CatalogSearch kind={KIND.PUBLICATION} gateway="audiobooks" />
