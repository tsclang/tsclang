#include "runtime.h"

static uintptr_t items_stack[16];
static uint8_t items_stack_top = 0;

void process(void) {
    (items_stack[items_stack_top++] = (uintptr_t)(42));
    const bool e = (items_stack_top == 0);
    tsc_out_bool(e);
    tsc_out_ch('\n');
    const int32_t val = ((int32_t)items_stack[--items_stack_top]);
    tsc_out_i32(val);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    process();
    return 0;
}
