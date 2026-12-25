#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

const Array_i32 *getRefArr_ref_Array_i32(const Array_i32 *a) {
    return a;
}

void _tsc_main(void) {
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_1, .length = 3, .capacity = 3};
    const Array_i32 *r = getRefArr_ref_Array_i32(&arr);
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_i32(r->data[0]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
