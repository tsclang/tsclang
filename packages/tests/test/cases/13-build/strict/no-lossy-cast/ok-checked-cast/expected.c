#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    int64_t big = 5000000000LL;
    opt_i32 _checked_0;
    _checked_0.has_value = (big >= (INT32_MIN) && big <= (INT32_MAX));
    _checked_0.value = _checked_0.has_value ? (int32_t)(big) : (int32_t)0;
    opt_i32 result = _checked_0;
    if (!result.has_value) {
        tsc_out_str("overflow\n");
    } else {
        tsc_out_i32((int32_t)(result.value));
        tsc_out_ch('\n');
    }
    return 0;
}
