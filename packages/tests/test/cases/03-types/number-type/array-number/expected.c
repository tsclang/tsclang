#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1.0, 2.0, 3.0};
    Array_f64 nums = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_out_u64((uint64_t)nums.length);
    tsc_out_ch('\n');
    return 0;
}
