#include "runtime.h"

typedef struct { int32_t count; } Counter;

static Counter ctr = {0};

void inc_mut_Counter(Counter *c) {
    c->count = (int32_t)((uint32_t)c->count + (uint32_t)1);
}

int main(void) {
    TSC_INIT();
    inc_mut_Counter(&ctr);
    inc_mut_Counter(&ctr);
    inc_mut_Counter(&ctr);
    tsc_out_i32(ctr.count);
    tsc_out_ch('\n');
    return 0;
}
