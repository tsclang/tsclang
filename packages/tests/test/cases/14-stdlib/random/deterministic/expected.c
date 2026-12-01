#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscRandom r1 = tsc_random_seed(123);
    TscRandom r2 = tsc_random_seed(123);
    tsc_out_bool(tsc_random_next_i32(&r1) == tsc_random_next_i32(&r2));
    tsc_out_ch('\n');
    return 0;
}
