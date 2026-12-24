#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner inner; } Src;
typedef struct { Inner *data; size_t length; size_t capacity; } Array_Inner;

#define tsc_array_free_Inner(arr) do { Array_Inner *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Inner_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Inner(arr, ...) do { Array_Inner *_a_ = (arr); Inner _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Src Src_new(void) {
    Src self = {0};
    { Inner _tsc_tmp = Inner_new(STR_LIT("bolt")); Inner_free(&self.inner); self.inner = _tsc_tmp; }
    return self;
}

static void Src_ship(const Src *self) {
    Array_Inner xs = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_Inner(&xs, self->inner);
    tsc_out_string(xs.data[0].tag);
    tsc_out_ch('\n');
    tsc_array_free_Inner(&xs);
}

static void Src_free(Src *self) {
    if (!self) return;
    Inner_free(&self->inner);
}

void _tsc_main(void) {
    Src s = Src_new();
    Src_ship(&s);
    Src_free(&s);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
