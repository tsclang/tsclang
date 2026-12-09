#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner *data; size_t length; size_t capacity; } Array_Inner;

#define tsc_array_free_Inner(arr) do { Array_Inner *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Inner_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Inner(arr, ...) do { Array_Inner *_a_ = (arr); Inner _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_clone_Inner(arr) ({ \
    Array_Inner *_ca_ = (arr); \
    Array_Inner _cr_; \
    _cr_.data = (Inner*)_tsc_arr_data_alloc(_ca_->length * sizeof(Inner)); \
    _cr_.length = _ca_->length; _cr_.capacity = _ca_->length; \
    for (size_t _ci_ = 0; _ci_ < _ca_->length; _ci_++) { _cr_.data[_ci_] = Inner_clone(&_ca_->data[_ci_]); } \
    _cr_; \
})

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Inner Inner_clone(const Inner *self) {
    Inner _r = *self;
    tsc_string_retain(_r.tag);
    return _r;
}

int main(void) {
    TSC_INIT();
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    Inner _lit_1[] = {Inner_new(_arg_0), Inner_new(STR_LIT("xy"))};
    Inner *_d_2 = (Inner*)_tsc_arr_data_alloc(2 * sizeof(Inner));
    memcpy(_d_2, _lit_1, 2 * sizeof(Inner));
    Array_Inner arr = {.data = _d_2, .length = 2, .capacity = 2};
    Array_Inner c = tsc_array_clone_Inner(&arr);
    tsc_out_u64((uint64_t)c.length);
    tsc_out_ch('\n');
    tsc_string_release(_arg_0);
    tsc_array_free_Inner(&c);
    tsc_array_free_Inner(&arr);
    return 0;
}
