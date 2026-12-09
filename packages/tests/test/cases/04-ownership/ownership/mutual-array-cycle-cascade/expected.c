#include "runtime.h"

typedef struct B B;
typedef struct { B *data; size_t length; size_t capacity; } Array_B;
typedef struct { Array_B bs; } A;
typedef struct { A *data; size_t length; size_t capacity; } Array_A;
struct B { Array_A as; String s; };

#define tsc_array_free_A(arr) do { Array_A *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) A_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_free_B(arr) do { Array_B *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) B_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_A(arr, ...) do { Array_A *_a_ = (arr); A _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (A*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(A)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_push_B(arr, ...) do { Array_B *_a_ = (arr); B _v_ = (__VA_ARGS__); tsc_string_retain(_v_.s); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (B*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(B)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void A_free(A *);
static void B_free(B *self) {
    if (!self) return;
    tsc_string_release(self->s);
    tsc_array_free_A(&self->as);
}

static void A_free(A *self) {
    if (!self) return;
    tsc_array_free_B(&self->bs);
}

void _tsc_main(void) {
    A a = {0};
    B b = {0};
    { String _tsc_tmp = STR_LIT("x"); tsc_string_release(b.s); b.s = _tsc_tmp; }
    tsc_array_push_B(&a.bs, b);
    b = (B){0};
    tsc_out_u64((uint64_t)a.bs.data[0].as.length);
    tsc_out_ch('\n');
    tsc_out_string(a.bs.data[0].s);
    tsc_out_ch('\n');
    B_free(&b);
    A_free(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
