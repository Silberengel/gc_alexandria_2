<script lang="ts">
  import { KIND } from '$lib/constants';
  import CatalogHub from './CatalogHub.svelte';
</script>

<CatalogHub kind={KIND.PUBLICATION} gateway="audiobooks" />
