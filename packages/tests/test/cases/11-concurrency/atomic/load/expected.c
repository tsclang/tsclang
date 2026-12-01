#include "runtime.h"
#include <stdatomic.h>

typedef struct { _Atomic int32_t value; } Atomic_i32;

int main(void) {
    TSC_INIT();
    Atomic_i32 counter = {.value = 10};
    const int32_t v = atomic_load_explicit(&counter.value, memory_order_acquire);
    tsc_out_i32(v);
    tsc_out_ch('\n');
    return 0;
}
