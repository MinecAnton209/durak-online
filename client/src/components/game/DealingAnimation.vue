<script setup>
import { onMounted, onUnmounted, reactive, ref } from 'vue';
import Card from './Card.vue';

const props = defineProps({
  trumpCard: Object,
});

const emit = defineEmits(['finished']);

const flyingCards = ref([]);
const showTrump = ref(false);
const trumpStyle = ref({});
const shuffling = ref(false);

// Timed-sequence fallback: guarantees the deal resolves even if 'finished'
// is missed (e.g. component unmount/tab switch) so the game never gets stuck.
let finished = false;
let safetyTimer = null;

const finish = () => {
  if (finished) return;
  finished = true;
  if (safetyTimer) clearTimeout(safetyTimer);
  emit('finished');
};

onMounted(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    safetyTimer = setTimeout(finish, 400);
    return;
  }
  startSequence();
  safetyTimer = setTimeout(finish, 6000);
});

onUnmounted(() => {
  if (safetyTimer) clearTimeout(safetyTimer);
});

const delay = (ms) => new Promise(r => setTimeout(r, ms));

const startSequence = async () => {
  shuffling.value = true;
  await delay(340);
  shuffling.value = false;

  await animateTrump();

  for (let i = 0; i < 6; i++) {
    spawnCard('me', i);
    await delay(60);
    spawnCard('opponent', i);
    await delay(60);
  }

  // Let the last card land (0.6s flight) before the overlay unmounts.
  await delay(620);
  finish();
};

const animateTrump = async () => {
  if (!props.trumpCard) return;

  showTrump.value = true;
  trumpStyle.value = {
    top: '50%', left: '50%', opacity: 0, zIndex: 50,
    transform: 'translate(-50%, -50%) rotate(-10deg) scale(0.6)',
    transition: 'all 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.2)'
  };
  await delay(30);

  trumpStyle.value = {
    top: '50%', left: '50%', opacity: 1, zIndex: 50,
    transform: 'translate(-50%, -50%) rotate(0deg) scale(1.3)',
    transition: 'all 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2)'
  };
  await delay(520);

  // Settle where the trump card sits during the game: the deck corner.
  trumpStyle.value = {
    top: '50%', left: '8%', opacity: 1, zIndex: 0,
    transform: 'translate(-50%, -50%) rotate(90deg) scale(0.7)',
    transition: 'all 0.5s cubic-bezier(0.5, 0, 0.75, 0)'
  };
  await delay(320);
};

const spawnCard = (target, index) => {
  const id = `deal-${target}-${index}`;
  const card = reactive({
    id,
    style: {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%) scale(0.55) rotate(0deg)',
      opacity: 0,
      transition: 'all 0.6s cubic-bezier(0.22, 1, 0.36, 1)'
    }
  });

  flyingCards.value.push(card);

  requestAnimationFrame(() => {
    const spread = index - 2.5;
    card.style.opacity = 1;
    if (target === 'me') {
      card.style.top = '100%';
      card.style.transform = `translate(calc(-50% + ${spread * 30}px), -100%) rotate(${spread * 5}deg) scale(1)`;
    } else {
      card.style.top = '0%';
      card.style.transform = `translate(calc(-50% + ${spread * 18}px), 0%) rotate(${180 + spread * 4}deg) scale(0.75)`;
    }
  });

  setTimeout(() => {
    flyingCards.value = flyingCards.value.filter(c => c.id !== id);
  }, 700);
};
</script>

<template>
  <div class="fixed inset-0 z-[100] pointer-events-none overflow-hidden">

    <div class="deal-spotlight absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full"></div>

    <div class="deal-stack absolute left-1/2 top-1/2 h-24 w-16 -translate-x-1/2 -translate-y-1/2 sm:h-28 sm:w-20 md:h-36 md:w-24"
      :class="{ 'deal-shuffle': shuffling }">
      <div class="absolute left-2 top-2 h-full w-full rounded-xl border border-black/40 bg-slate-800"></div>
      <div class="absolute left-1 top-1 h-full w-full rounded-xl border border-black/40 bg-slate-700"></div>
      <Card :is-back="true" class="relative shadow-2xl" />
    </div>

    <div v-if="showTrump" class="absolute h-24 w-16 sm:h-28 sm:w-20 md:h-36 md:w-24" :style="trumpStyle">
      <Card :rank="trumpCard.rank" :suit="trumpCard.suit" class="shadow-2xl" />
    </div>

    <div v-for="card in flyingCards" :key="card.id" class="absolute h-24 w-16 sm:h-28 sm:w-20 md:h-36 md:w-24"
      :style="card.style">
      <Card :is-back="true" />
    </div>

  </div>
</template>

<style scoped>
.deal-spotlight {
  background: radial-gradient(circle, rgba(0, 191, 165, 0.12), transparent 65%);
}

.deal-shuffle {
  animation: shuffle-wobble 0.42s ease-in-out;
}

@keyframes shuffle-wobble {

  0%,
  100% {
    transform: translate(-50%, -50%) rotate(0deg);
  }

  25% {
    transform: translate(-52%, -50%) rotate(-3deg);
  }

  50% {
    transform: translate(-48%, -50%) rotate(3deg);
  }

  75% {
    transform: translate(-51%, -50%) rotate(-1.5deg);
  }
}
</style>
