#include "runtime.h"

typedef struct { int32_t value; } Counter;

void increment_mut_Counter(Counter *c) {
    c->value = (int32_t)((uint32_t)c->value + (uint32_t)1);
}

int32_t read_ref_Counter(const Counter *c) {
    return c->value;
}

int main(void) {
    TSC_INIT();
    Counter cnt = {0};
    cnt.value = 0;
    increment_mut_Counter(&cnt);
    increment_mut_Counter(&cnt);
    tsc_out_i32(read_ref_Counter(&cnt));
    tsc_out_ch('\n');
    return 0;
}
