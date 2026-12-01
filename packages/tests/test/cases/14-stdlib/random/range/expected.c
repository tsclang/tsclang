#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscRandom rng = tsc_random_seed(1);
    const int32_t v = tsc_random_range_i32(&rng, 1, 6);
    tsc_out_bool(v >= 1 && v <= 6);
    tsc_out_ch('\n');
    return 0;
}
