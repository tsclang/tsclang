#include "runtime.h"

typedef struct { int32_t x; } P;
typedef struct { P *data; size_t length; size_t capacity; } Array_P;

#define tsc_array_free_P(arr) do { Array_P *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_P(arr, ...) do { Array_P *_a_ = (arr); P _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (P*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(P)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static P P_new(int32_t v) {
    P self = {0};
    self.x = v;
    return self;
}

void probe(void) {
    Array_P a = {.data = NULL, .length = 0, .capacity = 0};
    P p = P_new(1);
    P q = P_new(2);
    tsc_array_push_P(&a, p);
    tsc_array_push_P(&a, q);
    p = (P){0};
    q = (P){0};
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[0].x);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1].x);
    tsc_out_ch('\n');
    tsc_array_free_P(&a);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
