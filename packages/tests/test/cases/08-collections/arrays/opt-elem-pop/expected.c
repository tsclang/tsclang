#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;
typedef struct { opt_i32 *data; size_t length; size_t capacity; } Array_opt_i32;

#define tsc_array_free_opt_i32(arr) do { Array_opt_i32 *_a_ = (arr); if (_a_->data && _a_->capacity > 0) free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_opt_i32(arr, ...) do { Array_opt_i32 *_a_ = (arr); opt_i32 _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (opt_i32*)realloc(_a_->data, _nc_ * sizeof(opt_i32)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

#define tsc_array_pop_opt_i32(arr) ({ Array_opt_i32 *_a_ = (arr); opt_i32 _r_ = {false, 0}; if (_a_->length > 0) { _r_ = _a_->data[--_a_->length]; } _r_; })

int main(void) {
    TSC_INIT();
    opt_i32 _lit_0[] = {((opt_i32){true, 42}), ((opt_i32){false, 0})};
    Array_opt_i32 arr = {.data = _lit_0, .length = 2, .capacity = 2};
    opt_i32 a = tsc_array_pop_opt_i32(&arr);
    opt_i32 b = tsc_array_pop_opt_i32(&arr);
    tsc_out_i32((int32_t)(a.value));
    tsc_out_ch('\n');
    tsc_out_i32((int32_t)(b.value));
    tsc_out_ch('\n');
    return 0;
}
