#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int32_t sum_ref_Array_i32(const Array_i32 *data) {
    int32_t total = 0;
    for (int32_t i = 0; i < data->length; i++) {
        total = (int32_t)((uint32_t)total + (uint32_t)data->data[i]);
    }
    return total;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {1, 2, 3};
    Array_i32 data = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_out_i32(sum_ref_Array_i32(&data));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)data.length);
    tsc_out_ch('\n');
    return 0;
}
