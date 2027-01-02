#include "runtime.h"

typedef struct { tsc_closure *data; size_t length; size_t capacity; } Array_tsc_closure;

#define tsc_array_free_tsc_closure(arr) do { Array_tsc_closure *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) tsc_env_release(_a_->data[_i_].env); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_tsc_closure(arr, ...) do { Array_tsc_closure *_a_ = (arr); tsc_closure _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (tsc_closure*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(tsc_closure)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static int32_t _lambda_0_i32(void *_env) {
    return 42;
}

int32_t callFirst_Array_fn_i32(Array_tsc_closure cbs) {
    int32_t _ret_0 = ((int32_t (*)(void *))cbs.data[0].fn)(cbs.data[0].env);
    tsc_array_free_tsc_closure(&cbs);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    Array_tsc_closure fns = {0};
    tsc_array_push_tsc_closure(&fns, (tsc_closure){.env = NULL, .fn = (void*)_lambda_0_i32});
    tsc_out_i32(callFirst_Array_fn_i32(fns));
    tsc_out_ch('\n');
    fns = (Array_tsc_closure){0};
    tsc_array_free_tsc_closure(&fns);
    return 0;
}
