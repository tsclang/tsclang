#include "runtime.h"

typedef struct { String name; } Item;
typedef struct { Item *data; size_t length; size_t capacity; } Array_Item;

#define tsc_array_free_Item(arr) do { Array_Item *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Item_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Item(arr, ...) do { Array_Item *_a_ = (arr); Item _v_ = (__VA_ARGS__); tsc_string_retain(_v_.name); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Item*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Item)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_create_Item(cap) ({ size_t _c_ = (size_t)(cap); Item *_d_ = (Item*)_tsc_arr_data_alloc(_c_ * sizeof(Item)); (Array_Item){ .data = _d_, .length = 0, .capacity = _c_ }; })
#define tsc_array_set_checked_Item(arr, idx, val) do { \
    Array_Item *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    Item _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { Item_free(&_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void _tsc_main(void) {
    Array_Item arr = tsc_array_create_Item(2);
    { Item _tsc_tmp = Item_new(STR_LIT("a")); tsc_array_set_checked_Item(&arr, 0, _tsc_tmp); }
    Item it = Item_new(STR_LIT("b"));
    { Item _tsc_tmp = it; tsc_string_retain(_tsc_tmp.name); tsc_array_set_checked_Item(&arr, 1, _tsc_tmp); }
    tsc_out_string(arr.data[0].name);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[1].name);
    tsc_out_ch('\n');
    Item_free(&it);
    tsc_array_free_Item(&arr);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
