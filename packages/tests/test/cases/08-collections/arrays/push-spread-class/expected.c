#include "runtime.h"

typedef struct { int32_t x; String name; } P;
typedef struct { P *data; size_t length; size_t capacity; } Array_P;

#define tsc_array_free_P(arr) do { Array_P *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) P_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_P(arr, ...) do { Array_P *_a_ = (arr); P _v_ = (__VA_ARGS__); tsc_string_retain(_v_.name); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (P*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(P)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static P P_new(int32_t v, String n) {
    P self = {0};
    self.x = v;
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void P_free(P *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void probe(void) {
    Array_P a = {.data = NULL, .length = 0, .capacity = 0};
    Array_P b = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_P(&b, P_new(1, STR_LIT("one")));
    tsc_array_push_P(&b, P_new(2, STR_LIT("two")));
    for (size_t _spi_0 = 0; _spi_0 < b.length; _spi_0++) {
        tsc_string_retain(b.data[_spi_0].name);
        tsc_array_push_P(&a, b.data[_spi_0]);
    }
    (a).length;
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[0].x);
    tsc_out_ch('\n');
    tsc_out_string(a.data[1].name);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_string(b.data[0].name);
    tsc_out_ch('\n');
    tsc_array_free_P(&a);
    tsc_array_free_P(&b);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
