import {
  ArrowLeftOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Row,
  Skeleton,
  Space,
  theme,
  Typography,
} from 'antd';
import type { Dayjs } from 'dayjs';
import { useHotelPolicy } from '../../../hooks/use-stay-policy';

import { BookingDigitsInput } from '../components/booking-digits-input';
import {
  CCCD_PATTERN,
  VIETNAM_MOBILE_PATTERN,
  normalizeBookingPhone,
} from '../utils/guest-contact';
import { addOnUnitLabel } from '../types/addon-unit';
import { MealQuantityCalculator } from '../components/meal-quantity-calculator';
import type { MealQuantityInput } from '../utils/meal-quantity';
import { ChildAgesFields } from '../components/child-ages-fields';
import { BookingSummary } from '../components/booking-summary';
import type { AddOnCatalogItem, RoomTypeCatalogItem, SelectedAddOn } from '../types/booking';

interface GuestInformationPageProps {
  roomType?: RoomTypeCatalogItem;
  stayDates?: [Dayjs, Dayjs];
  adults?: number;
  children?: number;
  addOns?: AddOnCatalogItem[];
  selectedAddOns: SelectedAddOn[];
  addOnQuantities: Record<string, number>;
  mealInputs: Record<string, MealQuantityInput>;
  onMealChange: (addOn: AddOnCatalogItem, input: MealQuantityInput) => void;
  addOnsLoading: boolean;
  addOnsError: boolean;
  submitting: boolean;
  onQuantityChange: (addOn: AddOnCatalogItem, quantity: number) => void;
  onRetryAddOns: () => void;
  onBack: () => void;
  onSubmit: () => void;
}

export function GuestInformationPage(props: GuestInformationPageProps) {
  const policy = useHotelPolicy();
  const { token } = theme.useToken();
  const { roomType, stayDates, adults, children, addOns, selectedAddOns, addOnQuantities } = props;

  return (
    <section className="page-enter">
      <Typography.Text strong style={{ display: 'block', marginBottom: 28 }}>
        Thông tin khách hàng
      </Typography.Text>
      <Row gutter={[40, 32]}>
        <Col xs={24} xl={16}>
          <Card
            style={{ marginBottom: 30, borderColor: token.colorBorder }}
            title={
              <Space>
                <UserOutlined /> Thông tin khách chính
              </Space>
            }
          >
            <Row gutter={20}>
              <Col xs={24} md={12}>
                <Form.Item
                  label="Họ và tên"
                  name="fullName"
                  rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập họ tên.' }]}
                >
                  <Input size="large" placeholder="VD: Nguyễn Văn A" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="Địa chỉ email"
                  name="email"
                  rules={[
                    { required: true, message: 'Vui lòng nhập email.' },
                    { type: 'email', message: 'Email chưa đúng định dạng.' },
                  ]}
                >
                  <Input size="large" type="email" placeholder="email@vi-du.com" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="Số điện thoại"
                  name="phone"
                  rules={[
                    {
                      pattern: VIETNAM_MOBILE_PATTERN,
                      message: 'Số di động cần đủ 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.',
                    },
                  ]}
                >
                  <BookingDigitsInput
                    size="large"
                    type="tel"
                    autoComplete="tel-national"
                    normalize={normalizeBookingPhone}
                    placeholder="0912345678"
                    maxLength={10}
                    disabled={props.submitting}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item
                  label="Số CCCD"
                  name="identityNumber"
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: 'Vui lòng nhập số CCCD.',
                    },
                    { pattern: CCCD_PATTERN, message: 'Số CCCD phải gồm đúng 12 chữ số.' },
                  ]}
                >
                  <BookingDigitsInput
                    size="large"
                    placeholder="Nhập đủ 12 chữ số CCCD"
                    maxLength={12}
                    autoComplete="off"
                    disabled={props.submitting}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card
            style={{ marginBottom: 30, borderColor: token.colorBorder }}
            title={
              <Space>
                <TeamOutlined /> Số lượng khách
              </Space>
            }
          >
            <Row gutter={24}>
              <Col xs={24} md={12}>
                <div className="guest-counter">
                  <div>
                    <strong>Người lớn</strong>
                    <span>Từ {policy.adultFromAge ?? 12} tuổi trở lên</span>
                  </div>
                  <Form.Item name="adults" noStyle rules={[{ required: true }]}>
                    <InputNumber min={1} max={20} controls />
                  </Form.Item>
                </div>
              </Col>
              <Col xs={24} md={12}>
                <div className="guest-counter">
                  <div>
                    <strong>Trẻ em</strong>
                    <span>Dưới {policy.adultFromAge ?? 12} tuổi · tính cả trẻ nhỏ</span>
                  </div>
                  <Form.Item name="children" noStyle rules={[{ required: true }]}>
                    <InputNumber min={0} max={20} controls />
                  </Form.Item>
                </div>
              </Col>
            </Row>
          </Card>

          <ChildAgesFields count={children ?? 0} />
          <Space orientation="vertical" size={2} style={{ marginBottom: 20 }}>
            <Typography.Text strong>Nâng tầm kỳ nghỉ của bạn</Typography.Text>
            <Typography.Text type="secondary">Chọn dịch vụ bổ sung nếu cần.</Typography.Text>
          </Space>
          {props.addOnsLoading ? (
            <Skeleton active paragraph={{ rows: 3 }} />
          ) : props.addOnsError ? (
            <Alert
              type="error"
              showIcon
              message="Không tải được danh mục dịch vụ"
              action={<Button onClick={props.onRetryAddOns}>Thử lại</Button>}
            />
          ) : addOns?.length ? (
            <Row gutter={[14, 14]}>
              {addOns.map((addOn) => {
                const quantity = addOnQuantities[addOn.id] ?? 0;
                const selected = quantity > 0;
                return (
                  <Col xs={24} sm={12} lg={8} key={addOn.id}>
                    <Card
                      className="addon-card-interactive"
                      style={{
                        height: '100%',
                        minHeight: 190,
                        borderColor: selected ? token.colorPrimary : token.colorBorder,
                        background: selected ? token.colorFillAlter : token.colorBgContainer,
                      }}
                    >
                      <Flex vertical gap={8} style={{ minHeight: 142 }}>
                        <Flex justify="space-between" gap={8}>
                          <Typography.Text strong>{addOn.name}</Typography.Text>
                          <InputNumber
                            aria-label={`Số lượng ${addOn.name}`}
                            min={0}
                            max={1000}
                            precision={0}
                            value={quantity}
                            readOnly={addOn.quantityUnit === 'SERVING'}
                            controls={addOn.quantityUnit !== 'SERVING'}
                            onChange={
                              addOn.quantityUnit === 'SERVING'
                                ? undefined
                                : (value) => props.onQuantityChange(addOn, value ?? 0)
                            }
                          />
                        </Flex>
                        <Typography.Paragraph
                          type="secondary"
                          ellipsis={{ rows: 2 }}
                          style={{ margin: 0 }}
                        >
                          {addOn.description || addOn.code}
                        </Typography.Paragraph>
                        <Space size={4} style={{ marginTop: 'auto' }}>
                          <Typography.Text strong>{formatMoney(addOn.price)}</Typography.Text>
                          <Typography.Text type="secondary">
                            / {addOnUnitLabel(addOn.quantityUnit)}
                          </Typography.Text>
                        </Space>
                        <Typography.Text type="secondary">
                          Tổng số {addOnUnitLabel(addOn.quantityUnit)} cho cả kỳ lưu trú.
                        </Typography.Text>
                        {addOn.quantityUnit === 'SERVING' && (
                          <MealQuantityCalculator
                            nights={stayDates ? stayDates[1].diff(stayDates[0], 'day') : 1}
                            value={props.mealInputs[addOn.id]}
                            disabled={props.submitting}
                            onChange={(input) => props.onMealChange(addOn, input)}
                          />
                        )}
                      </Flex>
                    </Card>
                  </Col>
                );
              })}
            </Row>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa có dịch vụ đang hoạt động"
            />
          )}
        </Col>

        <Col xs={24} xl={8}>
          <BookingSummary
            roomType={roomType}
            stayDates={stayDates}
            adults={adults}
            children={children}
            addOns={selectedAddOns}
            submitting={props.submitting}
            onSubmit={props.onSubmit}
          />
          <Typography.Paragraph
            type="secondary"
            style={{
              marginTop: 20,
              fontSize: 11,
              letterSpacing: '0.12em',
              textAlign: 'center',
              textTransform: 'uppercase',
            }}
          >
            <SafetyCertificateOutlined /> Thông tin của bạn được bảo mật
          </Typography.Paragraph>
        </Col>
      </Row>
      <Button
        style={{ marginTop: 20, paddingInline: 0 }}
        type="link"
        icon={<ArrowLeftOutlined />}
        onClick={props.onBack}
      >
        Thay đổi hạng phòng
      </Button>
    </section>
  );
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
}
