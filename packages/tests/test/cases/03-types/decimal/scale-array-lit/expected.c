#include "runtime.h"

typedef struct { d32_t *data; size_t length; size_t capacity; } Array_d32;

#define tsc_array_free_d32(arr) do { Array_d32 *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)

int main(void) {
    TSC_INIT();
    d32_t _lit_0[] = {15000, 25000};
    d32_t *_d_1 = (d32_t*)_tsc_arr_data_alloc(2 * sizeof(d32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(d32_t));
    Array_d32 arr = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_array_free_d32(&arr);
    return 0;
}
