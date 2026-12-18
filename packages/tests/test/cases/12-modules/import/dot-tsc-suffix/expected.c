#include "runtime.h"

static int32_t a_counter = 0;

void a_bump(void) {
    a_counter = a_counter + 1;
}

int main(void) {
    TSC_INIT();
    a_bump();
    a_bump();
    tsc_out_i32(a_counter);
    tsc_out_ch('\n');
    return 0;
}
