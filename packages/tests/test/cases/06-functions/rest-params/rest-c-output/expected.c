#include "runtime.h"

int32_t join_i32(int32_t sep, int32_t *nums, int32_t nums_count) {
    int32_t result = 0;
    for (int32_t i = 0; i < nums_count; i++) {
        result = (int32_t)((uint32_t)(int32_t)((uint32_t)result + (uint32_t)nums[i]) + (uint32_t)sep);
    }
    return result;
}

int main(void) {
    TSC_INIT();
    int32_t _rest_0[] = {10, 20, 30};
    tsc_out_i32(join_i32(0, _rest_0, 3));
    tsc_out_ch('\n');
    return 0;
}
