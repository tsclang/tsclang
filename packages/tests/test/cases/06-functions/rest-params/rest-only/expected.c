#include "runtime.h"

int32_t sum(int32_t *args, int32_t args_count) {
    int32_t total = 0;
    for (int32_t i = 0; i < args_count; i++) {
        total = (int32_t)((uint32_t)total + (uint32_t)args[i]);
    }
    return total;
}

int main(void) {
    TSC_INIT();
    int32_t _rest_0[] = {1, 2, 3};
    tsc_out_i32(sum(_rest_0, 3));
    tsc_out_ch('\n');
    return 0;
}
